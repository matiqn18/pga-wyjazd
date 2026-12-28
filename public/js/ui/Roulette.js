/**
 * Ruletka jak dworcowy zegar: koło z imionami, kulka, najazd kamery, konfetti i śnieg.
 * Kołem kręci się ręką. Jasne pola (rózga, rybka, pudło) znaczą „kręć jeszcze raz”;
 * ile razy, losuje się po cichu (od 1 do MAX_SPINS kręceń), a grający tego nie widzi.
 * Wynik jest znany z góry (odszyfrowany los) – koło tylko go pokazuje, niczego nie losuje.
 *
 * new Roulette({ names, winner, sound, onSound }).play() → Promise<boolean>:
 * true = kulka trafiła w osobę, false = okno zamknięte przed wynikiem.
 */
import { shuffled } from '../core/shuffled.js';
import { GameDialog } from './GameDialog.js';

const TAU = Math.PI * 2;
const SPIN_MS = 7000;
const MAX_SPINS = 5;
const MISS_MS = 1700; // ile widać pudło, zanim można kręcić dalej
const MIN_NAMES = 8;
const FISH = '🐟';
const MISSES = [
  { miss: 'Rózga', text: 'Rózga! Kręć jeszcze raz' },
  { miss: FISH, text: 'Rybka! Kręć jeszcze raz' },
  { miss: 'Pudło', text: 'Pudło! Kręć jeszcze raz' },
];
const MAX_IMAGE = 2400; // bok obrazka koła w pikselach
const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const COLORS = { page: '#85ced1', pink: '#d11a76', ink: '#0e3a47', silver: '#dce4e7', white: '#ffffff', ball: '#ffe14d' };
/** Promienie jako ułamek promienia całego koła. */
const RING = { rotor: 0.8, names: 0.785, pocketOut: 0.565, pocketIn: 0.455, track: 0.895 };

const clamp = x => Math.max(0, Math.min(1, x));
const mod = (x, n) => ((x % n) + n) % n;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);

function image(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.round(size);
  const c = canvas.getContext('2d');
  c.translate(canvas.width / 2, canvas.height / 2);
  c.scale(canvas.width / 2, canvas.width / 2); // dalej promień koła = 1
  return { canvas, c };
}

function ring(c, outer, inner, fill) {
  c.beginPath();
  c.arc(0, 0, outer, 0, TAU);
  if (inner) c.arc(0, 0, inner, 0, TAU, true);
  c.fillStyle = fill;
  c.fill();
}

export class Roulette extends GameDialog {
  constructor(options) {
    super(options);
    // Mało osób: imiona powtarzają się na kole, żeby wyglądało jak prawdziwe.
    const once = shuffled(this.names);
    const all = Array.from({ length: Math.ceil(MIN_NAMES / once.length) }, () => once).flat();
    // Różowe, czarne, jasne: po każdych dwóch osobach jedno pole „kręć dalej”.
    this.pockets = [];
    for (let i = 0; i < all.length; i += 2) {
      all.slice(i, i + 2).forEach((name, j) => this.pockets.push({ name, label: name, color: j ? COLORS.ink : COLORS.pink }));
      const miss = MISSES[i / 2 % MISSES.length];
      this.pockets.push({ ...miss, label: miss.miss, color: COLORS.silver });
    }
    this.pocketAngle = TAU / this.pockets.length;
    this.spins = 1 + Math.floor(Math.random() * MAX_SPINS); // za którym razem kulka trafi w osobę
    this.used = 0;
    this.state = 'idle'; // idle → spin → miss → idle … albo done
    this.wheelAngle = Math.random() * TAU;
    this.ballAngle = 0;  // względem koła
    this.ballRadius = RING.track;
    this.target = 0;
    this.zoom = 0;   // 0 = całe koło, 1 = zbliżenie na wylosowaną przegródkę
    this.glow = 0;   // podświetlenie wyniku
  }

  get title() { return 'Ruletka Mikołajek'; }
  get className() { return 'roulette'; }

  markup() {
    return `<canvas class="roulette-wheel" aria-hidden="true"></canvas>
      <button type="button" class="roulette-grab" aria-label="Zakręć kołem"></button>
      <div class="roulette-hud">
        <div class="roulette-plate" aria-hidden="true">
          <span class="roulette-lead"></span>
          <strong class="roulette-name">&nbsp;</strong>
        </div>
        <p class="sr" role="status"></p>
        ${this.actions()}
      </div>`;
  }

  start() {
    this.lead = this.$('.roulette-lead');
    this.label = this.$('.roulette-name');
    this.status = this.$('[role=status]');
    this.lastFrame = performance.now();
    this.bindWheel();
    this.ready('Złap koło i zakręć');
    // Czcionka strony mogła się jeszcze nie wczytać, gdy powstawał obrazek z imionami.
    document.fonts?.load(`700 20px ${FONT}`).then(() => { if (this.element.open) this.rotor = this.drawRotor(); }, () => {});
  }

  /** Wymiary ekranu i obrazki, które potem tylko się obracają i skalują. */
  resize() {
    this.canvas = this.$('.roulette-wheel');
    this.hud = this.$('.roulette-hud');
    this.grab = this.$('.roulette-grab');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.dpr = dpr;
    this.w = this.canvas.width = Math.round(w * dpr);
    this.h = this.canvas.height = Math.round(h * dpr);
    const free = this.h - this.hud.offsetHeight * dpr;
    this.R = Math.max(60, Math.min(this.w * 0.47, free * 0.46));
    this.center = free / 2;
    this.grab.style.height = `${free / dpr}px`;
    this.focus = free * 0.46;
    this.zoomScale = w < 600 ? 2.3 : 1.8;
    this.imageSize = Math.min(MAX_IMAGE, this.R * 2 * this.zoomScale);
    this.bowl = this.drawBowl();
    this.rotor = this.drawRotor();
  }

  // ---------- ruch ----------

  /** Koło obraca się za palcem albo myszką, a machnięcie puszcza je w ruch. */
  bindWheel() {
    let last = null, turned = 0;
    const angleOf = e => Math.atan2(e.clientY * this.dpr - this.center, e.clientX * this.dpr - this.w / 2);
    this.grab.addEventListener('pointerdown', e => {
      if (this.state !== 'idle') return;
      last = angleOf(e);
      turned = 0;
      this.grab.setPointerCapture(e.pointerId);
    });
    this.grab.addEventListener('pointermove', e => {
      if (last === null) return;
      const angle = angleOf(e);
      const delta = mod(angle - last + Math.PI, TAU) - Math.PI;
      last = angle;
      turned += delta;
      this.wheelAngle += delta;
    });
    const release = () => {
      if (last === null) return;
      last = null;
      if (Math.abs(turned) > 0.25) this.spin(Math.sign(turned));
      else this.lead.textContent = 'Złap koło, przeciągnij i puść';
    };
    this.grab.addEventListener('pointerup', release);
    this.grab.addEventListener('pointercancel', release);
    // Klawiatura i czytniki ekranu: samo „click” bez wskaźnika.
    this.grab.addEventListener('click', e => { if (e.detail === 0) this.spin(1); });
  }

  /** Koło czeka na zakręcenie. */
  ready(text) {
    this.state = 'idle';
    this.lead.textContent = text;
    this.label.textContent = 'Ruletka';
    this.status.textContent = text;
    this.element.classList.add('is-ready');
    this.grab.focus({ preventScroll: true });
  }

  /** Rusza z miejsca, w którym koło i kulka stoją; kulka biegnie przeciwnie do koła. */
  spin(direction) {
    if (this.state !== 'idle') return;
    this.used++;
    const hit = this.used >= this.spins;
    const matching = this.pockets.flatMap((pocket, i) => ((hit ? pocket.name === this.winner : pocket.miss) ? [i] : []));
    this.target = matching[Math.floor(Math.random() * matching.length)];
    const ballEnd = this.target * this.pocketAngle;
    const wheelEnd = -Math.PI / 2 - ballEnd; // wylosowana przegródka staje na górze
    this.run = {
      hit, ballEnd, wheelEnd, fromRadius: this.ballRadius,
      wheelTurn: direction * (TAU * 2 + mod(direction * (wheelEnd - this.wheelAngle), TAU)),
      ballTurn: direction * (TAU * 7 + mod(direction * (this.ballAngle - ballEnd), TAU)),
    };
    this.state = 'spin';
    this.lastPocket = null;
    this.startedAt = performance.now();
    this.element.classList.remove('is-ready');
    this.lead.textContent = 'Kulka biegnie…';
    this.status.textContent = 'Koło się kręci';
  }

  /** Położenie w chwili p (0…1) kręcenia, a poza nim – tam, gdzie wszystko stoi. */
  position(p) {
    if (this.state === 'idle') {
      return { wheel: this.wheelAngle, angle: this.wheelAngle + this.ballAngle, relative: this.ballAngle, radius: this.ballRadius };
    }
    const { ballEnd, wheelEnd, wheelTurn, ballTurn, fromRadius } = this.run;
    const wheel = wheelEnd - wheelTurn * (1 - p) ** 2;
    const relative = ballEnd + ballTurn * (1 - p) ** 3;
    // Kulka: najpierw po bandzie, potem spada i coraz niżej podskakuje na przegródkach.
    const fall = clamp((p - 0.56) / 0.18);
    const bounce = clamp((p - 0.74) / 0.22);
    const hop = bounce > 0 && bounce < 1 ? Math.abs(Math.sin(bounce * Math.PI * 3)) * 0.075 * (1 - bounce) : 0;
    return { wheel, angle: wheel + relative, relative, radius: mix(mix(fromRadius, RING.track, smooth(clamp(p / 0.06))), 0.51, fall * fall) + hop };
  }

  draw(now) {
    const dt = Math.min(60, Math.max(0, now - this.lastFrame));
    this.lastFrame = now;
    const spinning = this.state === 'spin';
    const p = spinning ? clamp((now - this.startedAt) / SPIN_MS) : 1;
    if (spinning) {
      const pocket = mod(Math.round(this.position(p).relative / this.pocketAngle), this.pockets.length);
      if (pocket !== this.lastPocket) {
        this.lastPocket = pocket;
        this.label.textContent = this.pockets[pocket].label;
        if (p > 0.56) {
          this.sounds.tick();
          navigator.vibrate?.(6);
        } else if (pocket % 3 === 0) this.sounds.tick();
      }
      if (p >= 1) this.land();
    }
    const ease = 1 - Math.exp(-dt / 160);
    const landed = this.state === 'miss' || this.state === 'done';
    this.zoom += ((this.state === 'idle' ? 0 : smooth(clamp((p - 0.6) / 0.32))) - this.zoom) * ease;
    this.glow += ((landed ? 1 : 0) - this.glow) * ease;
    this.drawScene(p);
  }

  land() {
    this.wheelAngle = this.run.wheelEnd;
    this.ballAngle = this.run.ballEnd;
    this.ballRadius = 0.51;
    if (this.run.hit) {
      this.state = 'done';
      return this.win();
    }
    this.state = 'miss';
    const { miss, text } = this.pockets[this.target];
    this.lead.textContent = 'Puste pole';
    this.label.textContent = miss;
    this.missSound();
    setTimeout(() => { if (this.element.open) this.ready(text); }, MISS_MS);
  }

  showWinner() {
    this.lead.textContent = 'Robisz prezent dla';
    this.label.textContent = this.winner;
    this.status.textContent = `Robisz prezent dla: ${this.winner}`;
    this.grab.hidden = true;
  }

  // ---------- obrazki ----------

  /** Kreska od promienia do promienia, pod kątem (w obrotach). */
  mark(c, turn, from, to, width, color) {
    c.save();
    c.rotate(turn * TAU);
    c.fillStyle = color;
    c.fillRect(from, -width / 2, to - from, width);
    c.restore();
  }

  /** Nieruchoma tarcza dworcowego zegara: biały tor kulki z kreskami minut. */
  drawBowl() {
    const { canvas, c } = image(this.imageSize);
    ring(c, 0.995, 0, COLORS.ink);
    ring(c, 0.955, 0, COLORS.white);
    for (let i = 0; i < 60; i++) {
      const hour = i % 5 === 0;
      this.mark(c, i / 60, hour ? 0.845 : 0.9, 0.94, hour ? 0.024 : 0.009, COLORS.ink);
    }
    return canvas;
  }

  /** Obracająca się część: przegródki z imionami, a w środku mały zegar. */
  drawRotor() {
    const { canvas, c } = image(this.imageSize);
    ring(c, RING.rotor + 0.015, 0, COLORS.ink);
    this.pockets.forEach(({ color }, i) => {
      const from = (i - 0.5) * this.pocketAngle;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, RING.rotor, from, from + this.pocketAngle);
      c.closePath();
      c.fillStyle = color;
      c.fill();
    });
    ring(c, RING.pocketOut, RING.pocketIn, 'rgba(14, 58, 71, 0.3)'); // rowek na kulkę
    this.pockets.forEach((_, i) => this.mark(c, (i + 0.5) / this.pockets.length, RING.pocketIn, RING.rotor, 0.008, COLORS.white));
    this.drawNames(c);
    ring(c, RING.pocketIn + 0.012, 0, COLORS.ink);
    ring(c, RING.pocketIn - 0.02, 0, COLORS.white);
    for (let i = 0; i < 12; i++) this.mark(c, i / 12, 0.35, 0.41, 0.022, COLORS.ink);
    this.mark(c, 0.62, -0.06, 0.24, 0.045, COLORS.ink);
    this.mark(c, 0.95, -0.06, 0.34, 0.035, COLORS.ink);
    this.mark(c, 0.3, -0.1, 0.3, 0.014, COLORS.pink);
    ring(c, 0.045, 0, COLORS.pink);
    return canvas;
  }

  drawNames(c) {
    // Czcionki liczone w pikselach obrazka: przy promieniu 1 przeglądarka zaokrągla je za mocno.
    const px = this.imageSize / 2;
    const width = (RING.names - RING.pocketOut - 0.03) * px;
    const fontSize = Math.min(0.125, this.pocketAngle * 0.42) * px;
    c.save();
    c.scale(1 / px, 1 / px);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    this.pockets.forEach(({ label: name, miss }, i) => {
      c.save();
      c.fillStyle = miss ? COLORS.ink : COLORS.white;
      c.rotate(i * this.pocketAngle);
      if (name === FISH) { // na górze koła rybka ma pływać poziomo
        c.translate((RING.names + RING.pocketOut) / 2 * px, 0);
        c.rotate(Math.PI / 2);
        c.font = `${fontSize * 1.3}px ${FONT}`;
        c.fillText(FISH, 0, 0);
        c.restore();
        return;
      }
      // Długie imię: najpierw mniejsza czcionka, dopiero potem ucięcie. Krok po kroku,
      // bo szerokość liter nie maleje równo z rozmiarem.
      let size = fontSize;
      do {
        c.font = `700 ${size}px ${FONT}`;
        size *= 0.95;
      } while (c.measureText(name).width > width && size > fontSize * 0.36);
      c.fillText(this.fit(c, name, width), (RING.names + RING.pocketOut) / 2 * px, 0);
      c.restore();
    });
    c.restore();
  }

  fit(c, name, width) {
    if (c.measureText(name).width <= width) return name;
    let letters = [...name];
    while (letters.length > 1 && c.measureText(letters.join('') + '…').width > width) letters = letters.slice(0, -1);
    return letters.join('') + '…';
  }

  // ---------- klatka ----------

  drawScene(p) {
    const c = this.canvas.getContext('2d');
    const { wheel, angle, radius } = this.position(p);
    const R = this.R * mix(1, this.zoomScale, this.zoom);
    const x = this.w / 2;
    const y = mix(this.center, this.focus + 0.64 * R, this.zoom);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = COLORS.page;
    c.fillRect(0, 0, this.w, this.h);
    c.translate(x, y);
    c.scale(R, R);
    c.drawImage(this.bowl, -1, -1, 2, 2);
    c.save();
    c.rotate(wheel);
    c.drawImage(this.rotor, -1, -1, 2, 2);
    if (this.glow > 0.01) this.drawGlow(c);
    c.restore();
    // Smuga za kulką, dopóki jest szybka.
    if (this.state === 'spin' && p > 0.06 && p < 0.8) {
      for (let i = 10; i > 0; i--) {
        const past = this.position(Math.max(0, p - i * 0.0022));
        c.beginPath();
        c.arc(Math.cos(past.angle) * past.radius, Math.sin(past.angle) * past.radius, 0.026, 0, TAU);
        c.fillStyle = `rgba(14, 58, 71, ${0.16 * (1 - i / 11)})`;
        c.fill();
      }
    }
    this.drawBall(c, Math.cos(angle) * radius, Math.sin(angle) * radius);
  }

  drawBall(c, x, y) {
    c.beginPath();
    c.arc(x, y, 0.03, 0, TAU);
    c.fillStyle = COLORS.ball;
    c.fill();
    c.strokeStyle = COLORS.ink;
    c.lineWidth = 0.008;
    c.stroke();
  }

  /** Wynik: reszta koła przygasa, a wylosowana przegródka ma żółtą ramkę. */
  drawGlow(c) {
    const from = (this.target - 0.5) * this.pocketAngle, to = from + this.pocketAngle;
    c.beginPath();
    c.arc(0, 0, RING.rotor, to, from + TAU);
    c.arc(0, 0, RING.pocketIn, from + TAU, to, true);
    c.closePath();
    c.fillStyle = `rgba(133, 206, 209, ${0.72 * this.glow})`;
    c.fill();
    c.beginPath();
    c.arc(0, 0, RING.rotor, from, to);
    c.arc(0, 0, RING.pocketIn, to, from, true);
    c.closePath();
    c.save();
    c.globalAlpha = this.glow;
    c.strokeStyle = COLORS.ball;
    c.lineWidth = 0.02;
    c.stroke();
    c.restore();
  }
}
