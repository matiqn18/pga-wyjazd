import { keyOf } from './dom.js';

/** Kim jest osoba przy tym urządzeniu. Bez kont: samo imię, zapamiętane w localStorage. */
export class Identity {
  constructor(prefs) {
    this.prefs = prefs;
    this.name = prefs.get('imie');
  }

  get key() {
    return keyOf(this.name);
  }

  get known() {
    return Boolean(this.name);
  }

  set(name) {
    this.name = name.replace(/\s+/g, ' ').trim().slice(0, 24);
    this.prefs.set('imie', this.name);
  }

  clear() {
    this.name = '';
    this.prefs.set('imie', '');
  }

  /** Kiedy ostatnio admin zwolnił to imię dla kogoś innego (0 = nigdy). */
  releasedAt(state) {
    return Math.max(0, ...(state.released || []).filter(r => r.from === this.key).map(r => r.at));
  }

  /** Imię wybrane świadomie, więc wcześniejsze zwolnienia tego urządzenia nie dotyczą. */
  confirm(state) {
    this.prefs.set('imie-zwolnienie-' + this.key, String(this.releasedAt(state)));
  }

  /** Admin zwolnił imię, którym przedstawia się to urządzenie – trzeba zapytać, kto przy nim jest. */
  isReleased(state) {
    return this.known && this.releasedAt(state) > Number(this.prefs.get('imie-zwolnienie-' + this.key, '0'));
  }

  /** Admin zmienił tej osobie imię – urządzenie przechodzi na nowe. */
  followAlias(state) {
    const target = this.known && (state.aliases || {})[this.key];
    const person = target && state.people.find(p => p.key === target);
    if (person) this.set(person.name);
  }
}
