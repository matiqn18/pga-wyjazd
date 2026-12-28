import { GameDialog } from './GameDialog.js';
import { shuffled } from '../core/shuffled.js';

const TAU = Math.PI * 2;
const MAX_DROPS = 6;   // najpóźniej ta kulka trafia w osobę (grający tego nie widzi)
const ROWS = 16;       // parzyście, żeby kulka kończyła na środku przegródki
const SLOTS = 9;       // na zmianę: pudło, osoba, pudło…
const FISH = '🐟';
const MISSES = ['Rózga', FISH, 'Pudło', FISH, 'Rózga'];
const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const INK = '#0e3a47', PINK = '#d11a76', SILVER = '#dce4e7';

const clamp = (x, min, max) => Math.max(min, Math.min(max, x));

/** Plinko: kulka puszczona z góry odbija się od kołków i wpada do przegródki z osobą albo pudłem. */
export class Plinko extends GameDialog {
  constructor(options) {
    super(options);
    this.dropsLeft = 1 + Math.floor(Math.random() * MAX_DROPS);
    // Cztery przegródki z osobami: wylosowana i inne (przy małej ekipie imiona się powtarzają).
    const others = shuffled(this.names.filter(n => n !== this.winner));
    const people = shuffled([this.winner, ...Array.from({ length: 3 }, (_, i) => others[i % others.length] ?? this.winner)]);
    this.slots = Array.from({ length: SLOTS }, (_, i) => (i % 2 ? { label: people[(i - 1) / 2], person: true } : { label: MISSES[i / 2] }));
    this.ball = { x: (SLOTS - 1) / 2, y: null };
    this.lit = new Map(); // kołek → kiedy oberwał
    this.landed = null;
  }

  get title() { return 'Plinko'; }
  get className() { return 'plinko'; }

  board() {
    return '<canvas class="plinko-board" tabindex="0" role="button" aria-label="Puść kulkę; strzałki w lewo i w prawo wybierają miejsce"></canvas>';
  }

  /**
   * Droga kulki: jej położenie (w przegródkach) nad kolejnymi rzędami kołków. W każdym rzędzie
   * odbija się o pół przegródki w lewo albo w prawo, losowo, ale tak, żeby zdążyć do celu.
   */
  static path(start, target) {
    const path = [start];
    for (let left = ROWS - 1; left >= 0; left--) {
      const x = path[path.length - 1];
      const options = [x - 0.5, x + 0.5].filter(next => next >= 0 && next <= SLOTS - 1 && Math.abs(target - next) <= left / 2);
      path.push(options[Math.floor(Math.random() * options.length)]);
    }
    return path;
  }

  start() {
    this.canvas.focus({ preventScroll: true });
    let held = false;
    const follow = e => {
      const box = this.canvas.getBoundingClientRect();
      this.ball.x = clamp((e.clientX - box.left) / box.width * SLOTS - 0.5, 0, SLOTS - 1);
    };
    this.canvas.addEventListener('pointerdown', e => {
      if (this.busy || this.done) return;
      held = true;
      this.canvas.setPointerCapture(e.pointerId);
      follow(e);
    });
    this.canvas.addEventListener('pointermove', e => { if (held) follow(e); });
    this.canvas.addEventListener('pointerup', () => {
      if (held) this.drop();
      held = false;
    });
    this.canvas.addEventListener('pointercancel', () => { held = false; });
    this.canvas.addEventListener('keydown', e => {
      if (this.busy || this.done) return;
      const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (move) this.ball.x = clamp(Math.round(this.ball.x) + move, 0, SLOTS - 1);
      else if (e.key === 'Enter' || e.key === ' ') this.drop();
      else return;
      e.preventDefault();
    });
    this.say('Przesuń kulkę palcem i puść');
  }

  resize() {
    this.canvas = this.$('.plinko-board');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.dpr = dpr;
    this.w = this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.h = this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
    this.unit = this.w / SLOTS;
    this.slotHeight = this.h * 0.19;
    this.top = this.h * 0.13;
    this.gap = (this.h - this.top - this.slotHeight) / ROWS;
    this.pegRadius = Math.min(this.unit, this.gap * 1.6) * 0.09;
    this.ballRadius = Math.min(this.unit * 0.24, this.gap * 0.42);
    this.restY = this.top * 0.45;
  }

  pegY(row) {
    return this.top + row * this.gap;
  }

  async drop() {
    if (this.busy || this.done) return;
    this.busy = true;
    this.landed = null;
    this.say('Leci…');
    const hit = --this.dropsLeft <= 0;
    const start = Math.round(this.ball.x);
    const from = this.ball.x;
    await this.tween(140, t => { this.ball.x = from + (start - from) * t; });
    const targets = this.slots.flatMap((s, i) => ((hit ? s.label === this.winner && s.person : !s.person) ? [i] : []));
    const target = targets[Math.floor(Math.random() * targets.length)];
    const path = Plinko.path(start, target);
    // Wysokości liczone w rzędach, żeby zmiana rozmiaru okna w trakcie niczego nie zepsuła.
    const above = row => this.pegY(row) - this.pegRadius - this.ballRadius;
    await this.tween(260, t => { this.ball.y = this.restY + (above(0) - this.restY) * t * t; });
    for (let row = 0; row < ROWS; row++) {
      this.lit.set(`${row}:${path[row]}`, performance.now());
      this.sounds.tone(700 + row * 45, { length: 0.05, volume: 0.07 });
      navigator.vibrate?.(5);
      const last = row === ROWS - 1;
      const ms = last ? 330 : 125 + row * 7; // pod koniec wolniej, dla napięcia
      await this.tween(ms, t => {
        const end = last ? this.h - this.slotHeight * 0.14 : above(row + 1);
        this.ball.x = path[row] + (path[row + 1] - path[row]) * Math.min(1, last ? t * 2 : t);
        this.ball.y = above(row) + (end - above(row)) * (1.45 * t * t - 0.45 * t);
      });
    }
    this.landed = target;
    if (hit) return this.win();
    const { label } = this.slots[target];
    this.say(`${label === FISH ? `Rybka ${FISH}` : `${label}!`} Puść następną kulkę`);
    this.missSound();
    await this.tween(900);
    this.ball = { x: start, y: null };
    this.busy = false;
  }

  draw(now) {
    const c = this.canvas.getContext('2d');
    const { w, h, unit } = this;
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, w, h);
    // Tor, po którym przesuwa się kulkę.
    c.fillStyle = '#dce4e7';
    c.fillRect(unit * 0.5, this.restY - this.dpr, w - unit, 2 * this.dpr);
    this.drawSlots(c);
    for (let row = 0; row < ROWS; row++) {
      for (let x = row % 2 ? -0.5 : 0; x <= SLOTS - 0.5; x++) {
        const glow = Math.max(0, 1 - (now - (this.lit.get(`${row}:${x}`) ?? -1e9)) / 450);
        c.beginPath();
        c.arc((x + 0.5) * unit, this.pegY(row), this.pegRadius * (1 + glow * 0.8), 0, TAU);
        c.fillStyle = glow > 0 ? PINK : INK;
        c.fill();
      }
    }
    const x = (this.ball.x + 0.5) * unit, y = this.ball.y ?? this.restY, r = this.ballRadius;
    if (!this.busy && !this.done) this.drawHint(c, x, y, now);
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fillStyle = this.done ? '#ffe14d' : PINK;
    c.fill();
    c.strokeStyle = INK;
    c.lineWidth = 1.5 * this.dpr;
    c.stroke();
  }

  drawSlots(c) {
    const { unit, h, slotHeight: height } = this;
    this.slots.forEach((slot, i) => {
      const x = i * unit, y = h - height;
      const on = this.landed === i;
      c.globalAlpha = this.landed === null || on ? 1 : 0.35;
      c.fillStyle = on && slot.person ? PINK : slot.person ? INK : SILVER;
      c.fillRect(x, y, unit, height);
      c.save();
      c.translate(x + unit / 2, y + height * 0.39); // na dole zostaje miejsce na kulkę
      if (slot.label !== FISH) c.rotate(-Math.PI / 2); // rybka pływa poziomo
      c.fillStyle = slot.person ? '#ffffff' : INK;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      let size = Math.min(unit * 0.62, 28 * this.dpr);
      const smallest = size * 0.4;
      do {
        c.font = `700 ${size}px ${FONT}`;
        size *= 0.94;
      } while (c.measureText(slot.label).width > height * 0.7 && size > smallest);
      c.fillText(slot.label, 0, 0, height * 0.72);
      c.restore();
      c.globalAlpha = 1;
      c.fillStyle = '#ffffff';
      if (i) c.fillRect(x - this.dpr, y, 2 * this.dpr, height);
    });
  }

  /** Strzałki po bokach kulki: można ją przesuwać. */
  drawHint(c, x, y, now) {
    const away = this.ballRadius * (1.9 + 0.35 * Math.sin(now / 260)), s = this.ballRadius * 0.5;
    c.strokeStyle = INK;
    c.lineWidth = 2.5 * this.dpr;
    c.beginPath();
    for (const side of [-1, 1]) {
      c.moveTo(x + side * away, y - s);
      c.lineTo(x + side * (away + s), y);
      c.lineTo(x + side * away, y + s);
    }
    c.stroke();
  }
}
