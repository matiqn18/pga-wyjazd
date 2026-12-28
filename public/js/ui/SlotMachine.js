import { esc } from '../core/dom.js';
import { avatar } from './components.js';
import { GameDialog } from './GameDialog.js';

const MAX_PULLS = 10;       // najpóźniej to pociągnięcie wygrywa (grający tego nie widzi)
const REEL_MS = [1000, 1500, 2100];
const SUSPENSE_MS = 1500;   // trzecia linia jedzie dłużej, gdy dwie pierwsze się zgadzają
const NEAR_MISS = 0.45;     // jak często pudło wygląda na „prawie”
const STOPS_PER_SECOND = 15;
const MISSES = { Rybka: '🐟', Rózga: '🌿', Pudło: '✕' }; // stacje bez osoby; trójka z nich nigdy nie wypada

const pick = list => list[Math.floor(Math.random() * list.length)];

/** Jednoręki bandyta: bębny to trzy linie ze stacjami. Trzy razy ta sama osoba w ramce = wynik. */
export class SlotMachine extends GameDialog {
  constructor(options) {
    super(options);
    this.symbols = [...this.names.map(name => ({ name })), ...Object.keys(MISSES).map(id => ({ id }))];
    this.pullsLeft = 1 + Math.floor(Math.random() * MAX_PULLS);
  }

  get title() { return 'Jednoręki bandyta'; }
  get className() { return 'bandit'; }

  board() {
    return `<div class="bandit-board">
      <div class="bandit-window" aria-hidden="true">${'<div class="reel"><div class="reel-strip"></div></div>'.repeat(3)}</div>
      <button type="button" class="lever" aria-label="Pociągnij za wajchę"><i class="lever-arm"></i><i class="lever-knob"></i></button>
    </div>`;
  }

  start() {
    this.lever = this.$('.lever');
    const columns = this.columns(this.result(false)); // przed pierwszą grą też nie może stać trójka
    this.reels = [...this.element.querySelectorAll('.reel')].map((el, i) => {
      const reel = { el, strip: el.firstElementChild, stops: columns[i] };
      this.rest(reel);
      return reel;
    });
    this.bindLever();
    this.ready('Pociągnij wajchę w dół. Trzy razy ta sama osoba i wszystko jasne.');
  }

  // ---------- wajcha ----------

  /** Wajchę ciągnie się w dół palcem albo myszką; z klawiatury działa Enter i spacja. */
  bindLever() {
    let from = null, moved = 0;
    this.lever.addEventListener('pointerdown', e => {
      if (this.busy || this.done) return;
      from = e.clientY;
      moved = 0;
      this.lever.setPointerCapture(e.pointerId);
      this.lever.classList.add('is-held');
    });
    this.lever.addEventListener('pointermove', e => {
      if (from === null) return;
      moved = Math.max(0, Math.min(1, (e.clientY - from) / 130));
      this.setLever(moved);
    });
    const release = pulled => {
      if (from === null) return;
      from = null;
      this.lever.classList.remove('is-held');
      this.setLever(0);
      if (pulled) this.pull();
      else this.say('Pociągnij wajchę mocniej, aż na sam dół.');
    };
    this.lever.addEventListener('pointerup', () => release(moved > 0.45));
    this.lever.addEventListener('pointercancel', () => release(false));
    // Klawiatura i czytniki ekranu: samo „click” bez wskaźnika.
    this.lever.addEventListener('click', e => {
      if (e.detail !== 0 || this.busy || this.done) return;
      this.setLever(1);
      setTimeout(() => this.setLever(0), 260);
      this.pull();
    });
  }

  /** 0 = wajcha w górze, 1 = na dole; ramię obraca się wokół osi, więc widać je w skrócie. */
  setLever(amount) {
    this.lever.style.setProperty('--tilt', Math.cos(amount * Math.PI * 0.8).toFixed(3));
  }

  ready(text) {
    this.busy = false;
    this.lever.classList.add('is-ready');
    this.lever.focus({ preventScroll: true });
    this.say(text);
  }

  // ---------- losowanie ----------

  /** Trzy stacje w ramce: trafienie albo pudło (czasem „prawie”, ale nigdy trójka). */
  result(hit) {
    if (hit) return [0, 0, 0].map(() => ({ name: this.winner }));
    const first = Math.random() < NEAR_MISS ? { name: pick(this.names) } : pick(this.symbols);
    const others = this.symbols.filter(s => s.name !== first.name || s.id !== first.id);
    if (first.name && Math.random() < NEAR_MISS) return [first, first, pick(others)];
    return [first, pick(others), pick(this.symbols)];
  }

  /** Trzy stacje na każdej linii: w ramce `line`, a nad nią i pod nią nigdy trójka, żeby nie myliła. */
  columns(line) {
    const above = this.result(false), below = this.result(false);
    return line.map((symbol, i) => [above[i], symbol, below[i]]);
  }

  async pull() {
    if (this.busy || this.done) return;
    this.busy = true;
    const hit = --this.pullsLeft <= 0;
    const line = this.result(hit);
    const columns = this.columns(line);
    const same = Boolean(line[0].name) && line[0].name === line[1].name;
    this.lever.classList.remove('is-ready');
    this.reels.forEach(reel => reel.el.classList.remove('is-same'));
    this.say('Jadą trzy linie…');
    this.sounds.tone(180, { length: 0.18, type: 'sawtooth', volume: 0.05 });
    navigator.vibrate?.(25);
    await Promise.all(this.reels.map(async (reel, i) => {
      await this.run(reel, columns[i], REEL_MS[i] + (i === 2 && same ? SUSPENSE_MS : 0));
      this.sounds.tone(320 + i * 60, { length: 0.09, volume: 0.15 });
      navigator.vibrate?.(15);
      if (i !== 1 || !same) return;
      this.reels[0].el.classList.add('is-same');
      reel.el.classList.add('is-same');
      this.element.classList.add('is-tense');
    }));
    this.element.classList.remove('is-tense');
    if (hit) return this.win();
    this.ready(same ? 'Tak blisko! Ciągnij dalej.' : pick(['Pudło. Ciągnij dalej.', 'Jeszcze nie teraz.', 'Mikołaj trzyma w niepewności.']));
  }

  stop(symbol) {
    const sign = symbol.name ? avatar(symbol.name) : `<span class="av">${MISSES[symbol.id]}</span>`;
    const label = symbol.name ?? symbol.id;
    return `<div class="stop${[...label].length > 8 ? ' is-long' : ''}">${sign}<b>${esc(label)}</b></div>`;
  }

  /** Linia stoi: zostają tylko trzy widoczne stacje. */
  rest(reel) {
    reel.strip.innerHTML = reel.stops.map(s => this.stop(s)).join('');
    reel.strip.style.transform = '';
  }

  /** Taśma zjeżdża w dół: na jej początku są nowe stacje, na końcu to, co widać teraz. */
  async run(reel, next, ms) {
    const passing = Array.from({ length: Math.round(ms / 1000 * STOPS_PER_SECOND) }, () => pick(this.symbols));
    const all = [...next, ...passing, ...reel.stops];
    const distance = all.length - next.length;
    reel.strip.innerHTML = all.map(s => this.stop(s)).join('');
    reel.stops = next;
    let passed = null;
    await this.tween(ms, t => {
      // Rozbieg, równy bieg i hamowanie z lekkim cofnięciem.
      const eased = 1 - (1 - t) ** 2.4 * (1 + 0.6 * t);
      const overshoot = t > 0.86 ? Math.sin((t - 0.86) / 0.14 * Math.PI) * 0.12 : 0;
      const left = distance * (1 - eased) - overshoot;
      reel.strip.style.transform = `translateY(calc(var(--stop) * ${(-left).toFixed(4)}))`;
      if (Math.floor(left) === passed) return;
      passed = Math.floor(left);
      if (reel === this.reels[0]) this.sounds.tick();
    });
    this.rest(reel);
  }
}
