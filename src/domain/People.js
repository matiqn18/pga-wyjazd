'use strict';
const Service = require('./Service');
const UserError = require('../util/UserError');
const { clean, keyOf } = require('../util/text');

/**
 * Osoby z ekipy. Bez kont: osoba to imię wysłane z przeglądarki.
 * `actor` w innych serwisach to `{ key, name }` zwrócone przez `resolve`.
 */
class People extends Service {
  /**
   * Osoba wykonująca akcję; pierwsza akcja z nowym imieniem dopisuje osobę do ekipy.
   * Imię zwolnione przez admina wymaga świadomego wyboru (`confirmed`), bo stary telefon
   * poprzedniej osoby dalej się nim przedstawia.
   */
  resolve(rawName, { confirmed = false } = {}) {
    const name = clean(rawName, 24);
    if (!name) UserError.fail('Najpierw podaj imię.');
    const key = this.canonicalKey(keyOf(name));
    if (!this.data.people[key]) {
      if (!confirmed && this.data.released.some(r => r.from === key)) UserError.fail(`Imię „${name}” zostało zwolnione. Wybierz jeszcze raz, kim jesteś.`);
      this.data.people[key] = { name, joinedAt: Date.now() };
      this.trip.history.record(name, 'join');
    }
    return { key, name: this.data.people[key].name };
  }

  /** Stare imię po zmianie przez admina prowadzi do tej samej osoby. */
  canonicalKey(key) {
    const target = this.data.aliases[key];
    return target && this.data.people[target] ? target : key;
  }

  /** Obecny klucz osoby, której klucz zapisano w chwili `at` (np. autora zdjęcia). */
  keyAt(key, at) {
    const released = this.data.released.find(r => r.from === key && at < r.at);
    return released ? released.to : this.canonicalKey(key);
  }

  /** Klucz istniejącej osoby z danych od klienta; `role` trafia do komunikatu błędu. */
  require(key, role) {
    key = String(key ?? '');
    if (!Object.hasOwn(this.data.people, key)) UserError.fail(`Nie ma takiej osoby (${role}).`);
    return key;
  }

  nameOf(key) {
    return this.data.people[key].name;
  }

  /**
   * `release` = stare imię jest wolne dla kogoś innego; bez tego prowadzi dalej do tej samej osoby.
   */
  rename(actor, ctx, key, rawName, release = false) {
    this.requireAdmin(ctx);
    key = this.require(key, 'zmiana imienia');
    const name = clean(rawName, 24);
    if (!name) UserError.fail('Wpisz nowe imię.');
    const old = this.nameOf(key);
    if (name === old) return;
    const newKey = keyOf(name);
    if (newKey !== key) {
      if (this.data.people[newKey]) UserError.fail(`Osoba „${this.nameOf(newKey)}” już jest.`);
      this.rekey(key, newKey);
      if (release) {
        delete this.data.aliases[key];
        this.data.released.push({ from: key, to: newKey, at: Date.now() });
      }
    }
    this.data.people[newKey].name = name;
    for (const idea of this.data.ideas) if (idea.byKey === newKey) idea.by = name;
    this.record(actor, 'person_rename', { from: old, to: name, ...(release && newKey !== key ? { release: true } : {}), admin: true });
  }

  remove(actor, ctx, key) {
    this.requireAdmin(ctx);
    key = this.require(key, 'usuwanie');
    if (key === actor.key) UserError.fail('Nie możesz usunąć samego siebie.');
    if (this.data.expenses.some(x => x.payer === key || x.split.includes(key))) {
      UserError.fail('Ta osoba ma wydatki. Najpierw je usuń albo zmień, potem usuń osobę.');
    }
    if (this.data.santa.people[key] && this.data.santa.drawnAt) {
      UserError.fail('Ta osoba bierze udział w Mikołajkach po losowaniu. Najpierw cofnij losowanie.');
    }
    const name = this.nameOf(key);
    const d = this.data;
    delete d.people[key];
    delete d.plans[key];
    delete d.locations[key];
    delete d.santa.people[key];
    if (d.santa.last) {
      delete d.santa.last.people[key];
      delete d.santa.last.boxes[key];
      if (d.santa.last.pairs) delete d.santa.last.pairs[key];
    }
    if (d.santa.exclusions) d.santa.exclusions = d.santa.exclusions.filter(pair => !pair.includes(key));
    for (const [id, votes] of Object.entries(d.interest)) {
      delete votes[key];
      if (!Object.keys(votes).length) delete d.interest[id];
    }
    for (const [from, to] of Object.entries(d.aliases)) if (from === key || to === key) delete d.aliases[from];
    this.record(actor, 'person_del', { to: name, admin: true });
  }

  /** Przenosi osobę na nowy klucz we wszystkich miejscach i zapamiętuje alias starego. */
  rekey(from, to) {
    const d = this.data;
    const move = (map) => { if (from in map) { map[to] = map[from]; delete map[from]; } };
    move(d.people);
    move(d.plans);
    move(d.locations);
    move(d.santa.people);
    move(d.santa.boxes);
    if (d.santa.last) {
      move(d.santa.last.people);
      move(d.santa.last.boxes);
    }
    for (const pairs of [d.santa.pairs, d.santa.last?.pairs]) {
      if (!pairs) continue;
      move(pairs);
      for (const [giver, receiver] of Object.entries(pairs)) if (receiver === from) pairs[giver] = to;
    }
    for (const p of Object.values(d.santa.people)) if (p.avoid === from) p.avoid = to;
    for (const pair of d.santa.exclusions || []) pair.forEach((k, i) => { if (k === from) pair[i] = to; });
    for (const votes of Object.values(d.interest)) move(votes);
    for (const idea of d.ideas) if (idea.byKey === from) idea.byKey = to;
    for (const x of d.expenses) {
      if (x.payer === from) x.payer = to;
      if (x.byKey === from) x.byKey = to;
      x.split = x.split.map(k => (k === from ? to : k));
    }
    for (const [alias, target] of Object.entries(d.aliases)) if (target === from) d.aliases[alias] = to;
    for (const r of d.released) if (r.to === from) r.to = to;
    d.released = d.released.filter(r => r.from !== r.to); // powrót do dawnego imienia
    delete d.aliases[to];
    d.aliases[from] = to;
  }
}

module.exports = People;
