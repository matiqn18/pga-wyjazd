'use strict';
const crypto = require('crypto');
const Service = require('./Service');
const UserError = require('../util/UserError');
const { clean } = require('../util/text');
const { parseGrosze } = require('../util/money');

const MIN_PEOPLE = 3;
const DRAW_TRIES = 5000; // losowania od nowa, aż żadna para nie trafi na wykluczenie
const SEARCH_STEPS = 300000; // potem przeszukiwanie z nawrotami, dla bardzo ciasnych warunków
const BOX_SIZE = 2048; // każdy los ma tę samą długość, żeby rozmiar nie zdradzał adresata
const B64_32 = /^[A-Za-z0-9_-]{43}$/; // 32 bajty w base64url

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

/**
 * Mikołajki: zapisy (dane do paczki) i losowanie, którego wynik strona pokazuje tylko losującemu.
 *
 * Przy zapisie przeglądarka tworzy parę kluczy ECDH P-256: prywatny zostaje u niej,
 * serwer dostaje publiczny i skrót tokenu (token = dowód, że to ta sama przeglądarka).
 * Losowanie: jeden cykl (nikt nie losuje siebie ani osoby, która losuje jego), a dane
 * wylosowanej osoby trafiają do „pudełka” zaszyfrowanego kluczem publicznym losującego
 * (ECIES: ECDH + HKDF + AES-256-GCM). Same pary „kto kogo” są też w `pairs`, tylko po to,
 * żeby w następnej edycji nikt nie miał tej samej osoby. API nigdy ich nie zwraca.
 *
 * Model (`data.santa`):
 *   people   { [klucz]: { pub: { x, y }, auth, contact, amount, avoid, at } }
 *            auth = sha256(token), amount = ile najwyżej może wydać (grosze; widzi tylko admin i ta osoba),
 *            avoid = kogo miała w poprzedniej edycji (klucz albo null, gdy nie wiadomo)
 *   boxes    { [klucz losującego]: { epk: { x, y }, iv, ct } }
 *   pairs    { [klucz losującego]: klucz wylosowanej osoby } albo null (przed losowaniem i w losowaniach sprzed zapisu par)
 *   drawnAt  czas losowania albo null
 *   exclusions  [ [klucz, klucz] ]   pary, które nie losują siebie nawzajem (np. mieszkają razem)
 *   limit    limit na prezent w groszach albo null; ustala admin po zebraniu kwot
 *   last     poprzednia edycja: { drawnAt, people: { [klucz]: { auth } }, boxes, pairs } albo null
 *
 * Kto kogo miał poprzednio, serwer bierze z `last.pairs`. Losowanie z 2026 nie ma par:
 * wtedy przeglądarka przy zapisie otwiera stary los i podaje `avoid`.
 */
class Santa extends Service {
  get santa() {
    return this.data.santa;
  }

  get drawn() {
    return Boolean(this.santa.drawnAt);
  }

  get exclusions() {
    return this.santa.exclusions || (this.santa.exclusions = []);
  }

  /** Para bez kolejności jako tekst do porównań. */
  static pairId(a, b) {
    return JSON.stringify([a, b].sort());
  }

  isExcluded(a, b) {
    const id = Santa.pairId(a, b);
    return (this.santa.exclusions || []).some(([x, y]) => Santa.pairId(x, y) === id);
  }

  /** Admin oznacza, że te dwie osoby nie mogą wylosować siebie nawzajem (w żadną stronę). */
  exclude(actor, ctx, a, b) {
    this.requireOrganizer(ctx);
    if (this.drawn) UserError.fail('Najpierw cofnij losowanie.');
    [a, b] = [this.requireListed(a), this.requireListed(b)];
    if (a === b) UserError.fail('Wybierz dwie różne osoby.');
    if (this.isExcluded(a, b)) return;
    this.exclusions.push([a, b].sort());
    this.record(actor, 'santa_exclude', { from: this.nameOf(a), to: this.nameOf(b), ...(ctx.admin ? { admin: true } : {}) });
  }

  include(actor, ctx, a, b) {
    this.requireOrganizer(ctx);
    if (this.drawn) UserError.fail('Najpierw cofnij losowanie.');
    if (!this.isExcluded(a, b)) return;
    const id = Santa.pairId(String(a), String(b));
    this.santa.exclusions = this.exclusions.filter(([x, y]) => Santa.pairId(x, y) !== id);
    this.record(actor, 'santa_include', { from: this.nameOf(a), to: this.nameOf(b), ...(ctx.admin ? { admin: true } : {}) });
  }

  requireListed(key) {
    key = String(key ?? '');
    if (!Object.hasOwn(this.santa.people, key)) UserError.fail('Tej osoby nie ma na liście Mikołajek.');
    return key;
  }

  nameOf(key) {
    return this.data.people[key]?.name || key;
  }

  /** Zapis albo zmiana własnych danych (tylko przed losowaniem, tylko tym samym tokenem). */
  join(actor, { pub, token, contact, amount, avoid }) {
    if (this.drawn) UserError.fail('Losowanie już było. Zmiany są możliwe dopiero po cofnięciu losowania.');
    const auth = sha256(Santa.requireToken(token));
    const existing = this.santa.people[actor.key];
    if (existing && !Santa.sameHash(existing.auth, auth)) {
      UserError.fail('Ta osoba jest już zapisana na innym urządzeniu. Otwórz link z kluczem albo poproś admina o usunięcie z listy.');
    }
    const entry = {
      pub: Santa.requirePublicKey(pub),
      auth,
      contact: Santa.cleanContact(contact),
      amount: parseGrosze(amount),
      avoid: this.requireAvoid(actor.key, avoid),
      at: existing ? existing.at : Date.now(),
    };
    this.santa.people[actor.key] = entry;
    if (!existing) this.record(actor, 'santa_join');
  }

  /** Kogo ta osoba miała w poprzedniej edycji; '?' = nie pamięta. */
  requireAvoid(key, avoid) {
    const last = this.santa.last;
    if (!last || !Object.hasOwn(last.people, key)) return null;
    if (last.pairs) return last.pairs[key] || null;
    if (avoid === '?') return null;
    avoid = String(avoid ?? '');
    if (avoid === key || !Object.hasOwn(last.people, avoid)) UserError.fail('Zaznacz, komu robisz prezent w poprzednich Mikołajkach.');
    return avoid;
  }

  leave(actor, { token }) {
    if (this.drawn) UserError.fail('Losowanie już było.');
    this.requireOwn(actor, token);
    delete this.santa.people[actor.key];
    this.record(actor, 'santa_leave');
  }

  /** Dane dla właściciela tokenu: własny zapis, zaszyfrowany los i los z poprzedniej edycji (`lastBox`). */
  mine(key, token) {
    const hash = B64_32.test(String(token ?? '')) ? sha256(token) : '';
    const { people, boxes, last } = this.santa;
    const lastBox = (last && last.people[key] && Santa.sameHash(last.people[key].auth, hash) && last.boxes[key]) || null;
    const entry = people[key];
    if (!entry) return { joined: false, lastBox };
    if (!Santa.sameHash(entry.auth, hash)) return { joined: true, keyOk: false };
    return {
      joined: true, keyOk: true, contact: entry.contact, amount: entry.amount ?? null, avoid: last?.pairs ? null : entry.avoid ?? null,
      box: boxes[key] || null, lastBox,
    };
  }

  /** Kto ile może wydać – tylko dla admina. Bez ADMIN_PASSWORD nikt tego nie zobaczy. */
  amounts(ctx) {
    this.requireAdmin(ctx);
    const last = this.santa.last;
    return Object.entries(this.santa.people)
      .map(([key, p]) => ({
        key,
        amount: p.amount ?? null,
        lastUnknown: Boolean(last && Object.hasOwn(last.people, key) && !p.avoid),
      }))
      .sort((a, b) => (a.amount ?? Infinity) - (b.amount ?? Infinity) || a.key.localeCompare(b.key, 'pl'));
  }

  setLimit(actor, ctx, value) {
    this.requireOrganizer(ctx);
    if (this.drawn) UserError.fail('Losowanie już było. Najpierw cofnij losowanie.');
    const limit = parseGrosze(value);
    if (limit === this.santa.limit) return;
    this.santa.limit = limit;
    this.record(actor, 'santa_limit', { amount: limit, ...(ctx.admin ? { admin: true } : {}) });
  }

  /** Kolejny rok: losy idą do `last`, dane do paczek i kwoty znikają, wykluczenia zostają. */
  newEdition(actor, ctx) {
    this.requireOrganizer(ctx);
    if (!this.drawn) UserError.fail('Nowa edycja jest możliwa dopiero po losowaniu.');
    const { people, boxes, pairs, drawnAt } = this.santa;
    this.santa.last = {
      drawnAt,
      boxes,
      pairs: pairs || null,
      people: Object.fromEntries(Object.entries(people).map(([key, p]) => [key, { auth: p.auth }])),
    };
    Object.assign(this.santa, { people: {}, boxes: {}, pairs: null, drawnAt: null, limit: null });
    this.record(actor, 'santa_new', ctx.admin ? { admin: true } : {});
  }

  /** `ignoreLast`: admin odpuszcza warunek „nie ta sama osoba co w poprzedniej edycji”. */
  draw(actor, ctx, { ignoreLast } = {}) {
    this.requireOrganizer(ctx);
    if (this.drawn) UserError.fail('Losowanie już było.');
    const keys = Object.keys(this.santa.people);
    if (keys.length < MIN_PEOPLE) UserError.fail(`Do losowania potrzeba co najmniej ${MIN_PEOPLE} osób.`);
    if (!this.santa.limit) UserError.fail('Najpierw ustal limit na prezent.');
    const forbidden = this.forbiddenReceivers(keys, { ignoreLast: ignoreLast === true });
    if (!Santa.shuffle(keys, forbidden)) {
      const lastIsTheProblem = ignoreLast !== true && Santa.shuffle([...keys], this.forbiddenReceivers(keys, { ignoreLast: true }));
      UserError.fail(lastIsTheProblem
        ? 'Nie da się wylosować tak, żeby nikt nie miał tej samej osoby co poprzednio. Odznacz ten warunek albo dopisz więcej osób.'
        : 'Nie da się wylosować przy tych wykluczeniach. Usuń któreś albo dopisz więcej osób.');
    }
    const boxes = {};
    const pairs = {};
    keys.forEach((giver, i) => {
      const receiver = keys[(i + 1) % keys.length];
      pairs[giver] = receiver;
      boxes[giver] = Santa.seal(this.santa.people[giver].pub, { key: receiver, name: this.nameOf(receiver), ...this.santa.people[receiver].contact });
    });
    // Kolejność wpisów jak na liście zapisów, nie jak w losowaniu.
    this.santa.boxes = Object.fromEntries(Object.keys(this.santa.people).map(k => [k, boxes[k]]));
    this.santa.pairs = Object.fromEntries(Object.keys(this.santa.people).map(k => [k, pairs[k]]));
    this.santa.drawnAt = Date.now();
    this.record(actor, 'santa_draw', { n: keys.length, ...(ctx.admin ? { admin: true } : {}) });
  }

  /** { [klucz losującego]: Set kluczy, których nie może wylosować }. */
  forbiddenReceivers(keys, { ignoreLast }) {
    const forbidden = Object.fromEntries(keys.map(k => [k, new Set([k])]));
    for (const [a, b] of this.exclusions) {
      forbidden[a]?.add(b);
      forbidden[b]?.add(a);
    }
    if (!ignoreLast) for (const k of keys) if (this.santa.people[k].avoid) forbidden[k].add(this.santa.people[k].avoid);
    return forbidden;
  }

  /**
   * Układa `keys` w kolejkę, w której każdy daje następnemu (ostatni pierwszemu); false = nie da się.
   * Fisher–Yates z kryptograficznym losowaniem, powtarzany, aż nikt nie trafi na zakazaną osobę:
   * każdy dozwolony układ jest tak samo prawdopodobny. Przy bardzo ciasnych warunkach
   * układ znajduje przeszukiwanie z nawrotami w losowej kolejności.
   */
  static shuffle(keys, forbidden) {
    const mix = list => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };
    for (let attempt = 0; attempt < DRAW_TRIES; attempt++) {
      mix(keys);
      if (keys.every((giver, i) => !forbidden[giver].has(keys[(i + 1) % keys.length]))) return true;
    }
    let steps = 0;
    const path = [keys[0]];
    const extend = () => {
      const giver = path[path.length - 1];
      if (path.length === keys.length) return !forbidden[giver].has(path[0]);
      for (const next of mix(keys.filter(k => !path.includes(k) && !forbidden[giver].has(k)))) {
        if (++steps > SEARCH_STEPS) return false;
        path.push(next);
        if (extend()) return true;
        path.pop();
      }
      return false;
    };
    if (!extend()) return false;
    keys.splice(0, keys.length, ...path);
    return true;
  }

  undraw(actor, ctx) {
    this.requireOrganizer(ctx);
    if (!this.drawn) return;
    this.santa.boxes = {};
    this.santa.pairs = null;
    this.santa.drawnAt = null;
    this.record(actor, 'santa_undraw', ctx.admin ? { admin: true } : {});
  }

  /** Usunięcie kogoś z listy (np. zgubiony klucz) – tylko przed losowaniem. Wykluczenia zostają, bo osoba zwykle zapisuje się od nowa. */
  remove(actor, ctx, key) {
    this.requireOrganizer(ctx);
    if (this.drawn) UserError.fail('Najpierw cofnij losowanie.');
    key = String(key ?? '');
    if (!Object.hasOwn(this.santa.people, key)) UserError.fail('Tej osoby nie ma na liście.');
    delete this.santa.people[key];
    this.record(actor, 'santa_remove', { to: this.nameOf(key), ...(ctx.admin ? { admin: true } : {}) });
  }

  /** Bez ADMIN_PASSWORD losować i porządkować listę może każdy, z nim – tylko admin. */
  requireOrganizer(ctx) {
    if (this.config.adminEnabled) this.requireAdmin(ctx);
  }

  requireOwn(actor, token) {
    const entry = this.santa.people[actor.key];
    if (!entry) UserError.fail('Nie ma cię na liście.');
    if (!Santa.sameHash(entry.auth, sha256(Santa.requireToken(token)))) UserError.fail('Na tym urządzeniu nie ma twojego klucza.');
  }

  // ---------- walidacja i szyfrowanie ----------

  static requireToken(token) {
    if (!B64_32.test(String(token ?? ''))) UserError.fail('Brak klucza z tego urządzenia.');
    return token;
  }

  static requirePublicKey(pub) {
    const x = String(pub?.x ?? ''), y = String(pub?.y ?? '');
    if (!B64_32.test(x) || !B64_32.test(y)) UserError.fail('Niepoprawny klucz.');
    try {
      crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' });
    } catch {
      UserError.fail('Niepoprawny klucz.');
    }
    return { x, y };
  }

  static cleanContact(c = {}) {
    const digits = String(c.phone ?? '').replace(/[\s()-]/g, '').replace(/^(\+48|0048)/, '');
    if (!/^\d{9}$/.test(digits)) UserError.fail('Podaj numer telefonu (9 cyfr).');
    const email = clean(c.email, 80);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) UserError.fail('Niepoprawny e-mail.');
    const locker = clean(c.locker, 16).toUpperCase();
    if (!/^[A-Z0-9-]{4,16}$/.test(locker)) UserError.fail('Wybierz paczkomat (np. KRA01M).');
    return {
      fullName: clean(c.fullName, 60),
      phone: digits.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3'),
      email,
      locker,
      lockerAddress: clean(c.lockerAddress, 140),
      wish: clean(c.wish, 300),
    };
  }

  static sameHash(a, b) {
    return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  }

  /** ECIES dla klucza publicznego P-256; odpowiednik w przeglądarce: public/js/core/SantaKey.js. */
  static seal(pub, payload) {
    const json = Buffer.from(JSON.stringify(payload), 'utf8');
    if (json.length > BOX_SIZE) UserError.fail('Za dużo danych w zapisie.');
    const plain = Buffer.concat([json, Buffer.alloc(BOX_SIZE - json.length, 0x20)]);
    const eph = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const recipient = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', ...pub }, format: 'jwk' });
    const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: recipient });
    const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.alloc(0), 'pga-mikolaj', 32));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    const { x, y } = eph.publicKey.export({ format: 'jwk' });
    return { epk: { x, y }, iv: iv.toString('base64url'), ct: ct.toString('base64url') };
  }
}

module.exports = Santa;
