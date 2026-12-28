'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { Config } = require('../src/Config');
const Trip = require('../src/domain/Trip');
const Actions = require('../src/domain/Actions');
const HttpServer = require('../src/http/HttpServer');
const JsonFileStore = require('../src/storage/JsonFileStore');
const MediaStore = require('../src/media/MediaStore');

const TEAM = { admin: false };
const HOUR = 3600e3;

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pga-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function startServer(t, prepare = () => {}, env = {}) {
  const dir = tempDir(t);
  const config = Config.fromEnv({ PASSWORD: 'x', DATA_DIR: dir, ...env }, path.join(__dirname, '..'));
  config.port = 0;
  const store = new JsonFileStore(dir);
  const trip = Trip.load(store, config);
  const actions = new Actions(trip);
  prepare(actions);
  const media = new MediaStore(path.join(dir, 'media'), new JsonFileStore(dir, { name: 'media' })).load();
  const server = new HttpServer({ config, trip, store, actions, media }).listen();
  t.after(() => { server.close(); server.closeAllConnections(); });
  if (!server.listening) await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/api/login', { method: 'POST', body: '{"password":"x"}' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = (url, options = {}) => fetch(base + url, { ...options, headers: { cookie, ...options.headers } });
  return { base, call, actions, store, media };
}

test('kopie: uszkodzony plik nie wypiera dobrych', t => {
  const dir = tempDir(t);
  const backup = path.join(dir, 'backup');
  fs.mkdirSync(backup);
  for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(backup, `pga-2026-12-0${i}.json`), JSON.stringify({ v: i }));
  const before = fs.readdirSync(backup);
  fs.writeFileSync(path.join(dir, 'pga.json'), '{"v":6');
  for (let i = 0; i < 6; i++) assert.throws(() => new JsonFileStore(dir).read(), /uszkodzony.*backup/);
  assert.deepEqual(fs.readdirSync(backup), before);
});

test('kopie: restart bez zmian nie dokłada powtórek, a dzienna trzyma stan sprzed zmian', t => {
  const dir = tempDir(t);
  new JsonFileStore(dir).write({ v: 1 });
  for (let i = 0; i < 6; i++) assert.deepEqual(new JsonFileStore(dir).read(), { v: 1 });
  const backup = path.join(dir, 'backup');
  assert.equal(fs.readdirSync(backup).length, 1);
  const store = new JsonFileStore(dir);
  store.write({ v: 2 });
  store.write({ v: 3 });
  const daily = fs.readdirSync(backup).filter(f => f.includes('-dzien-'));
  assert.equal(daily.length, 1);
  assert.equal(fs.readFileSync(path.join(backup, daily[0]), 'utf8'), '{"v":1}');
  assert.deepEqual(store.read(), { v: 3 });
});

test('kopie: starsze ponad limit znikają, startowe i dzienne osobno', t => {
  const dir = tempDir(t);
  const backup = path.join(dir, 'backup');
  fs.mkdirSync(backup);
  for (let i = 10; i < 30; i++) {
    fs.writeFileSync(path.join(backup, `pga-dzien-2025-01-${i}.json`), '{}');
    fs.writeFileSync(path.join(backup, `pga-2025-01-${i}T00.json`), '{}');
  }
  fs.writeFileSync(path.join(dir, 'pga.json'), '{"v":1}');
  const store = new JsonFileStore(dir);
  store.read();
  store.write({ v: 2 });
  const files = fs.readdirSync(backup);
  assert.equal(files.filter(f => f.includes('-dzien-')).length, 14);
  assert.equal(files.filter(f => !f.includes('-dzien-')).length, 5);
});

test('wygasła lokalizacja znika z eksportu i z pliku', async t => {
  const share = actions => {
    const spot = { lat: 50, lng: 20 };
    actions.run('locate', { name: 'Ola', ...spot }, TEAM);
    actions.run('locate', { name: 'Jan', ...spot }, TEAM);
    actions.runGuest('locate', { name: 'Gość', ...spot });
    actions.trip.data.locations.ola.t -= 3 * HOUR;
    actions.trip.data.guestLocations['gość'].t -= 3 * HOUR;
  };
  const { call, actions, store } = await startServer(t, share);
  const saved = JSON.parse(fs.readFileSync(store.file, 'utf8')); // sprzątanie przy starcie
  assert.deepEqual(Object.keys(saved.locations), ['jan']);
  assert.deepEqual(saved.guestLocations, {});
  share(actions); // wygasła, a sprzątanie jeszcze nie przyszło
  const exported = await (await call('/api/export')).json();
  assert.deepEqual(Object.keys(exported.locations), ['jan']);
});

test('zepsute adresy i ciasteczka nie dają błędu 500', async t => {
  const { base } = await startServer(t);
  assert.equal((await fetch(base + '/%')).status, 404);
  assert.equal((await fetch(base + '/api/state', { headers: { cookie: 'sesja=%' } })).status, 401);
  const { port } = new URL(base);
  const status = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '//' }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(status, 400);
});

test('nazwy wbudowane w obiekty nie mogą być imieniem', async t => {
  const { call, actions } = await startServer(t);
  for (const name of ['__proto__', 'constructor']) {
    assert.throws(() => actions.run('away', { name, slot: 'Sobota|rano', away: true }, TEAM), /inne imię/);
    assert.throws(() => actions.runGuest('join', { name }), /inne imię/);
    assert.throws(() => actions.run('santaRemove', { name: 'Ola', key: name }, TEAM), /nie ma na liście/);
    assert.equal((await call('/api/santa/mine', { method: 'POST', body: JSON.stringify({ name }) })).status, 400);
  }
  assert.equal(({}).updatedAt, undefined);
});

test('powtórzony ostatni kawałek dostaje ten sam wynik zamiast błędu', async t => {
  const { call, media } = await startServer(t);
  const start = await call('/api/media/start', { method: 'POST', body: JSON.stringify({ name: 'Ola', file: 'a.jpg', size: 3 }) });
  const { id } = await start.json();
  const put = async () => (await call(`/api/media/upload/${id}?offset=0`, { method: 'PUT', body: 'abc' })).json();
  const first = await put();
  assert.equal(first.done, true);
  assert.deepEqual(await put(), first);
  assert.equal(media.items.length, 1);
});

test('bez PASSWORD serwer nie startuje, chyba że OPEN=1', () => {
  for (const env of [{}, { PASSWORD: '  ' }, { OPEN: '0' }]) assert.throws(() => Config.fromEnv(env, __dirname), /PASSWORD/);
  assert.equal(Config.fromEnv({ OPEN: '1' }, __dirname).password, '');
});

async function upload(call, name, file, text) {
  const start = await call('/api/media/start', { method: 'POST', body: JSON.stringify({ name, file, size: text.length }) });
  const { id } = await start.json();
  await call(`/api/media/upload/${id}?offset=0`, { method: 'PUT', body: text });
  return id;
}

test('kosz: usunięty plik widzi i przywraca admin, a po 30 dniach znika z dysku', async t => {
  const { call, media, actions } = await startServer(t, undefined, { ADMIN_PASSWORD: 'admin' });
  const post = (url, body, cookie) => call(url, { method: 'POST', body: JSON.stringify(body), ...(cookie ? { headers: { cookie } } : {}) });
  const login = await post('/api/adminLogin', { password: 'admin' });
  const team = (await fetch(login.url.replace('adminLogin', 'login'), { method: 'POST', body: '{"password":"x"}' })).headers.get('set-cookie').split(';')[0];
  const admin = `${team}; ${login.headers.get('set-cookie').split(';')[0]}`;

  const id = await upload(call, 'Ola', 'a.jpg', 'abc');
  const deleted = await (await post('/api/media/delete', { name: 'Ola', id })).json();
  assert.deepEqual(deleted, { items: [] }); // kosz tylko dla admina
  assert.ok(fs.existsSync(media.fileOf(id)));
  assert.deepEqual(actions.trip.data.events.filter(e => e.type === 'media_del').map(e => [e.who, e.file, e.owner]), [['Ola', 'a.jpg', 'Ola']]);
  assert.equal((await call('/api/media/zip')).status, 404);
  assert.equal((await post('/api/media/restore', { name: 'Ola', id })).status, 400);
  const { trash } = await (await call('/api/media', { headers: { cookie: admin } })).json();
  assert.equal(trash[0].deletedBy, 'Ola');
  const restored = await (await post('/api/media/restore', { name: 'Adm', id }, admin)).json();
  assert.deepEqual([restored.items.length, restored.trash.length], [1, 0]);
  assert.equal('deletedAt' in media.items[0], false);

  media.remove(id, 'Ola');
  media.purgeTrash();
  assert.ok(fs.existsSync(media.fileOf(id)));
  media.trash[0].deletedAt -= MediaStore.TRASH_MS;
  media.purgeTrash();
  assert.equal(fs.existsSync(media.fileOf(id)), false);
  assert.equal(media.trash.length, 0);
});

test('zwolnione imię: nowa osoba jest osobna, a dorobek poprzedniej zostaje przy niej', async t => {
  const { call, media, actions } = await startServer(t);
  const { people } = actions;
  const run = (action, body, ctx = TEAM) => actions.run(action, body, ctx);
  run('idea', { name: 'Kasia', title: 'Zoo' });
  const photo = media.find(await upload(call, 'Kasia', 'a.jpg', 'abc'));
  photo.at -= 1000;
  run('personRename', { name: 'Adm', key: 'kasia', newName: 'Kasia W', release: true }, { admin: true });
  assert.throws(() => run('join', { name: 'Kasia' }), /Wybierz jeszcze raz/); // stary telefon
  run('join', { name: 'Kasia', confirmed: true });
  run('idea', { name: 'Kasia', title: 'Kino' });
  assert.deepEqual(actions.trip.data.ideas.map(i => i.byKey), ['kasia w', 'kasia']);
  assert.equal(people.keyAt(photo.byKey, photo.at), 'kasia w');
  assert.equal(people.keyAt('kasia', Date.now() + 1), 'kasia');
  const stolen = await call('/api/media/delete', { method: 'POST', body: JSON.stringify({ name: 'Kasia', id: photo.id }) });
  assert.equal(stolen.status, 400);
  // Kolejne zmiany imion dalej prowadzą do właściwych osób.
  run('personRename', { name: 'Adm', key: 'kasia w', newName: 'Katarzyna' }, { admin: true });
  assert.equal(people.keyAt(photo.byKey, photo.at), 'katarzyna');
  run('personRename', { name: 'Adm', key: 'kasia', newName: 'Kaśka' }, { admin: true });
  assert.equal(people.keyAt(photo.byKey, photo.at), 'katarzyna');
  assert.equal(people.keyAt('kasia', Date.now() + 1), 'kaśka');
});

test('zmiana imienia bez zwolnienia: stare imię dalej prowadzi do tej samej osoby', async t => {
  const { actions } = await startServer(t);
  actions.run('join', { name: 'Kasia' }, TEAM);
  actions.run('personRename', { name: 'Adm', key: 'kasia', newName: 'Kasia W' }, { admin: true });
  actions.run('idea', { name: 'Kasia', title: 'Zoo' }, TEAM);
  assert.equal(actions.trip.data.ideas[0].by, 'Kasia W');
  assert.deepEqual(actions.trip.data.released, []);
});

test('historia: ze stanem idzie koniec, starsze porcje na żądanie, bez dziur i powtórek', async t => {
  const { EventLog } = await import('../public/js/model/EventLog.js');
  const { call, actions } = await startServer(t);
  const { data } = actions.trip;
  const add = n => { for (let i = 0; i < n; i++) data.events.push({ t: 1, who: 'Ola', type: 'join', n: data.events.length }); };
  const state = async () => (await call('/api/state')).json();
  const older = async log => log.prepend(await (await call('/api/events?before=' + log.from)).json());
  const complete = log => log.items.forEach((e, i) => assert.equal(e.n, log.from + i));

  add(450);
  const log = new EventLog();
  let s = await state();
  assert.deepEqual([s.events.length, s.eventsTotal], [200, 450]);
  log.update(s.events, s.eventsTotal);
  await older(log);
  assert.equal(log.items.length, 400);
  add(30); // nowe zdarzenia nie gubią już wczytanych starszych
  s = await state();
  log.update(s.events, s.eventsTotal);
  assert.equal(log.items.length, 430);
  await older(log);
  assert.deepEqual([log.from, log.items.length], [0, 480]);
  complete(log);
  add(700); // długa przerwa: luka, więc zaczyna od nowa
  s = await state();
  log.update(s.events, s.eventsTotal);
  assert.deepEqual([log.from, log.items.length], [980, 200]);
  complete(log);
  assert.equal((await (await call('/api/export')).json()).events.length, 1180);
  assert.equal((await (await call('/api/events?before=abc')).json()).from, 980);
});

test('pliki strony: z wersją na stałe, HTML sprawdzany, zły skrót nie utrwala treści', async t => {
  const { base } = await startServer(t);
  const seen = new Set();
  const crawl = async url => {
    if (seen.has(url)) return;
    seen.add(url);
    const response = await fetch(base + url);
    assert.equal(response.status, 200, url);
    if (url !== '/') assert.match(response.headers.get('cache-control'), /immutable/, url);
    const text = await response.text();
    for (const [, ref] of text.matchAll(/["']((?:\.{1,2}\/)?[\w./-]+\.(?:js|css)\?v=\w+)["']/g)) {
      const next = new URL(ref, base + url);
      await crawl(next.pathname + next.search);
    }
  };
  await crawl('/');
  assert.ok(seen.size > 40);
  assert.equal(new Set([...seen].map(u => u.split('?')[0])).size, seen.size); // każdy plik pod jednym adresem
  const html = await fetch(base + '/');
  assert.equal(html.headers.get('cache-control'), 'no-cache');
  const again = await fetch(base + '/', { headers: { 'if-none-match': 'W/' + html.headers.get('etag') } });
  assert.equal(again.status, 304);
  assert.equal((await fetch(base + '/style.css?v=0000000000')).headers.get('cache-control'), 'no-cache');
});
