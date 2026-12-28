'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Config } = require('../src/Config');
const Trip = require('../src/domain/Trip');
const Actions = require('../src/domain/Actions');
const Santa = require('../src/domain/Santa');
const HttpServer = require('../src/http/HttpServer');
const { migrate, SCHEMA } = require('../src/domain/migrations');

const ADMIN = { admin: true };
const TEAM = { admin: false };
const CONTACT = { phone: '600123456', locker: 'KRA01M' };

function setup(env = { ADMIN_PASSWORD: 'admin' }) {
  const config = Config.fromEnv({ OPEN: '1', ...env }, path.join(__dirname, '..'));
  const trip = new Trip(Trip.emptyData(), config);
  return { config, trip, actions: new Actions(trip) };
}

async function newKey() {
  const { SantaKey } = await import('../public/js/core/SantaKey.js');
  return SantaKey.generate();
}

async function crew(actions, names, keys = {}, extra = () => ({})) {
  for (const name of names) {
    const key = (keys[name] = keys[name] || (await newKey()));
    actions.run('santaJoin', { name, pub: key.publicKey, token: await key.token(), contact: CONTACT, amount: '50', ...extra(name) }, TEAM);
  }
  return keys;
}

/** { losujący: wylosowany } odczytane kluczami osób. */
async function results(actions, keys) {
  const out = {};
  for (const [name, key] of Object.entries(keys)) {
    out[name] = (await key.open(actions.santa.mine(name, await key.token()).box)).key;
  }
  return out;
}

test('losowanie wymaga limitu i admina', async () => {
  const { actions } = setup();
  await crew(actions, ['a', 'b', 'c']);
  assert.throws(() => actions.run('santaDraw', { name: 'a' }, ADMIN), /limit/);
  assert.throws(() => actions.run('santaLimit', { name: 'a', limit: '20' }, TEAM), /admin/);
  actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
  assert.throws(() => actions.run('santaDraw', { name: 'a' }, TEAM), /admin/);
  actions.run('santaDraw', { name: 'a' }, ADMIN);
});

test('dwie edycje: nikt nie ma siebie, współlokatora ani tej samej osoby co poprzednio', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  for (let round = 0; round < 15; round++) {
    const { actions, trip } = setup();
    const keys = await crew(actions, names);
    const homes = [['a', 'b'], ['c', 'd']];
    for (const [a, b] of homes) actions.run('santaExclude', { name: 'a', a, b }, ADMIN);
    actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
    actions.run('santaDraw', { name: 'a' }, ADMIN);
    const first = await results(actions, keys);

    actions.run('santaNewEdition', { name: 'a' }, ADMIN);
    assert.equal(trip.data.santa.limit, null);
    assert.equal(JSON.stringify(trip.data.santa).includes('600 123 456'), false);
    // Stary los da się jeszcze otworzyć własnym kluczem, żeby podać, kogo się miało.
    const { lastBox } = actions.santa.mine('a', await keys.a.token());
    assert.equal((await keys.a.open(lastBox)).key, first.a);
    assert.equal(actions.santa.mine('a', await keys.b.token()).lastBox, null);
    // Co druga runda: losowanie bez zapisanych par (2026), przeglądarka podaje je sama. Inaczej serwer wie to z bazy.
    const legacy = round % 2 === 1;
    if (legacy) trip.data.santa.last.pairs = null;
    else assert.deepEqual({ ...trip.data.santa.last.pairs }, first);
    assert.equal(trip.toPublic().santa.last.known, !legacy);

    await crew(actions, names, keys, name => (legacy ? { avoid: first[name] } : {}));
    assert.equal(actions.santa.amounts(ADMIN).some(r => r.lastUnknown), false);
    actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
    actions.run('santaDraw', { name: 'a' }, ADMIN);
    const second = await results(actions, keys);
    assert.equal(new Set(Object.values(second)).size, names.length);
    for (const n of names) {
      assert.notEqual(second[n], n);
      assert.notEqual(second[n], first[n]);
    }
    for (const drawn of [first, second]) for (const [a, b] of homes) {
      assert.notEqual(drawn[a], b);
      assert.notEqual(drawn[b], a);
    }
  }
});

test('niemożliwy warunek z poprzedniej edycji można odpuścić', async () => {
  const { actions, trip } = setup();
  const names = ['a', 'b', 'c'];
  const keys = await crew(actions, names);
  actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
  actions.run('santaDraw', { name: 'a' }, ADMIN);
  actions.run('santaNewEdition', { name: 'a' }, ADMIN);
  trip.data.santa.last.pairs = null;
  await assert.rejects(crew(actions, ['a'], keys), /Zaznacz/);
  const avoid = { a: 'b', b: 'a', c: 'a' };
  await crew(actions, names, keys, n => ({ avoid: avoid[n] }));
  actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
  assert.throws(() => actions.run('santaDraw', { name: 'a' }, ADMIN), /poprzednio/);
  actions.run('santaDraw', { name: 'a', ignoreLast: true }, ADMIN);
});

test('bardzo ciasne warunki: znajduje jedyny układ', () => {
  const keys = [...'abcdefghijkl'];
  const forbidden = Object.fromEntries(keys.map((k, i) => [k, new Set(keys.filter(o => o !== keys[(i + 1) % keys.length]))]));
  const order = [...keys].reverse();
  assert.equal(Santa.shuffle(order, forbidden), true);
  order.forEach((k, i) => assert.equal(forbidden[k].has(order[(i + 1) % order.length]), false));
});

test('wykluczenia zostają po ponownym zapisie, a zmiana imienia przenosi poprzednią edycję', async () => {
  const { actions, trip } = setup();
  const keys = await crew(actions, ['a', 'b', 'c', 'd']);
  actions.run('santaExclude', { name: 'a', a: 'a', b: 'b' }, ADMIN);
  actions.run('santaRemove', { name: 'a', key: 'b' }, ADMIN);
  assert.deepEqual(trip.data.santa.exclusions, [['a', 'b']]);
  await crew(actions, ['b'], keys);
  actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
  actions.run('santaDraw', { name: 'a' }, ADMIN);
  actions.run('santaNewEdition', { name: 'a' }, ADMIN);
  const giver = Object.entries(trip.data.santa.last.pairs).find(([, receiver]) => receiver === 'c')[0];
  await crew(actions, [giver], keys);
  actions.run('personRename', { name: 'a', key: 'c', newName: 'Cecylia' }, ADMIN);
  assert.equal(trip.data.santa.people[giver].avoid, 'cecylia');
  assert.equal(trip.data.santa.last.pairs[giver], 'cecylia');
  assert.ok(trip.data.santa.last.pairs.cecylia);
  assert.ok(trip.data.santa.last.people.cecylia && trip.data.santa.last.boxes.cecylia);
});

test('migracja: zrobione losowanie zachowuje limit 15 zł', () => {
  const data = { ...Trip.emptyData(), schema: 3, santa: { people: {}, boxes: {}, drawnAt: 123 } };
  assert.equal(migrate(data, {}), true);
  assert.equal(data.schema, SCHEMA);
  assert.deepEqual(data.santa, { people: {}, boxes: {}, drawnAt: 123, limit: 1500, last: null, pairs: null, exclusions: [] });
});

test('HTTP: kwoty widzi tylko admin, nie ma ich w stanie, historii ani eksporcie', async t => {
  const { config, trip, actions } = setup({ ADMIN_PASSWORD: 'admin' });
  const keys = await crew(actions, ['a', 'b', 'c'], {}, () => ({ amount: '73,31' }));
  config.port = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pga-'));
  const server = new HttpServer({ config, trip, actions, store: { file: dir, write() {} }, media: { purgeTrash() {} } }).listen();
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true }); });
  if (!server.listening) await new Promise(r => server.once('listening', r));
  const base = `http://localhost:${server.address().port}/api/`;

  assert.equal((await fetch(base + 'santa/amounts')).status, 400);
  for (const url of ['state', 'export']) assert.doesNotMatch(await (await fetch(base + url)).text(), /7331|73,31/);
  const mine = token => fetch(base + 'santa/mine', { method: 'POST', body: JSON.stringify({ name: 'a', token }) }).then(r => r.json());
  assert.deepEqual(await mine(await keys.b.token()), { joined: true, keyOk: false });
  assert.equal((await mine(await keys.a.token())).amount, 7331);

  const login = await fetch(base + 'adminLogin', { method: 'POST', body: JSON.stringify({ password: 'admin' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const { rows } = await (await fetch(base + 'santa/amounts', { headers: { cookie } })).json();
  assert.deepEqual(rows.map(r => r.amount), [7331, 7331, 7331]);
});

test('par nie ma w stanie, własnych danych ani liście kwot', async () => {
  const { actions, trip } = setup();
  const keys = await crew(actions, ['a', 'b', 'c']);
  actions.run('santaLimit', { name: 'a', limit: '20' }, ADMIN);
  actions.run('santaDraw', { name: 'a' }, ADMIN);
  assert.equal(Object.keys(trip.data.santa.pairs).length, 3);
  const visible = async () => JSON.stringify([trip.toPublic(), actions.santa.mine('a', await keys.a.token()), actions.santa.amounts(ADMIN)]);
  assert.doesNotMatch(await visible(), /"pairs"/);
  actions.run('santaNewEdition', { name: 'a' }, ADMIN);
  await crew(actions, ['a'], keys);
  assert.doesNotMatch(await visible(), /"pairs"|"avoid":"/);
});

test('bez ADMIN_PASSWORD nikt nie zobaczy kwot', () => {
  const { actions } = setup({});
  assert.throws(() => actions.santa.amounts(TEAM), /admin/);
});
