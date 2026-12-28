import { esc } from '../core/dom.js';
import { Flakes } from './Flakes.js';
import { Sounds } from './Sounds.js';

/**
 * Baza gier Mikołajek na cały ekran: okno, komunikat, dźwięk, animacje, finał z konfetti.
 * Wynik (`winner`) jest znany z góry, gra tylko go odkrywa.
 *
 * Podklasa podaje title i board() (HTML planszy), a w start() zaczyna grę i kończy ją przez win().
 * Gra z własnym układem okna (Roulette) nadpisuje też markup(), say() i showWinner().
 * play() → Promise<boolean>: true = wynik odkryty, false = okno zamknięte wcześniej.
 */
export class GameDialog {
  constructor({ names, winner, sound = false, onSound = () => {} }) {
    Object.assign(this, { names, winner, onSound });
    this.sounds = new Sounds(sound);
    this.tweens = [];
    this.done = false;
  }

  get title() { return ''; }
  get className() { return ''; }
  board() { return ''; }
  start() {}
  resize() {}
  /** Rysowanie co klatkę (gry na płótnie). */
  draw() {}

  markup() {
    return `<div class="game-in">
        <h2>${esc(this.title)}</h2>
        ${this.board()}
        <p class="game-message" role="status"></p>
        ${this.actions()}
      </div>`;
  }

  actions() {
    return `<div class="game-actions">
          <button type="button" class="is-main" data-done hidden>Zobacz dane do paczki</button>
          <button type="button" data-sound></button>
        </div>`;
  }

  play() {
    this.element = document.createElement('dialog');
    this.element.className = `game ${this.className}`;
    this.element.setAttribute('aria-label', this.title);
    this.element.innerHTML = `
      <button type="button" class="game-close" aria-label="Zamknij">×</button>
      ${this.markup()}
      <canvas class="game-sky" aria-hidden="true"></canvas>`;
    document.body.append(this.element);
    this.message = this.$('.game-message');
    this.doneButton = this.$('[data-done]');
    this.soundButton = this.$('[data-sound]');
    this.showSound();
    this.soundButton.addEventListener('click', () => {
      this.sounds.on = !this.sounds.on;
      this.onSound(this.sounds.on);
      this.showSound();
      this.sounds.tick();
    });
    this.doneButton.addEventListener('click', () => this.element.close());
    this.$('.game-close').addEventListener('click', () => this.element.close());
    // Bez tego przeglądarka potrafi zacząć przeciągać zaznaczony tekst i przerwać ruch.
    this.element.addEventListener('dragstart', e => e.preventDefault());
    this.element.showModal();
    this.flakes = new Flakes(this.$('.game-sky'));
    const onResize = () => {
      this.flakes.resize();
      this.resize();
    };
    window.addEventListener('resize', onResize);
    let last = performance.now();
    const loop = now => {
      this.step(now);
      this.draw(now);
      this.flakes.draw(Math.min(60, Math.max(0, now - last)));
      last = now;
      if (this.element.open) this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
    this.resize();
    this.start();
    return new Promise(resolve => {
      this.element.addEventListener('close', () => {
        cancelAnimationFrame(this.frame);
        window.removeEventListener('resize', onResize);
        this.tweens = [];
        this.sounds.close();
        this.element.remove();
        resolve(this.done);
      });
    });
  }

  $(selector) {
    return this.element.querySelector(selector);
  }

  showSound() {
    this.soundButton.textContent = this.sounds.on ? 'Wyłącz dźwięk' : 'Włącz dźwięk';
  }

  /** Animacja: update(0…1) co klatkę. Po zamknięciu okna po prostu się nie kończy. */
  tween(ms, update = () => {}) {
    return new Promise(resolve => this.tweens.push({ ms, update, resolve, start: performance.now() }));
  }

  step(now) {
    for (const tween of [...this.tweens]) {
      const t = Math.min(1, Math.max(0, (now - tween.start) / tween.ms));
      tween.update(t);
      if (t < 1) continue;
      this.tweens.splice(this.tweens.indexOf(tween), 1);
      tween.resolve();
    }
  }

  say(text) {
    this.message.textContent = text;
  }

  showWinner() {
    this.message.innerHTML = `Robisz prezent dla <strong>${esc(this.winner)}</strong>`;
  }

  missSound() {
    this.sounds.tone(200, { length: 0.3, type: 'sawtooth', volume: 0.05 });
    this.sounds.tone(140, { at: 0.18, length: 0.45, type: 'sawtooth', volume: 0.05 });
    navigator.vibrate?.(120);
  }

  win() {
    if (this.done) return;
    this.done = true;
    this.element.classList.add('is-done');
    this.showWinner();
    this.doneButton.hidden = false;
    this.doneButton.focus();
    this.sounds.fanfare();
    navigator.vibrate?.([60, 50, 60, 50, 180]);
    this.flakes.burst();
  }
}
