/**
 * Ruletka jak z kasyna: koło z imionami, kulka, światełka, na końcu konfetti i śnieg.
 * Wynik jest znany z góry (odszyfrowany los) – koło tylko go pokazuje, niczego nie losuje.
 *
 * new Roulette({ names, winner, sound, onSound }).play() → Promise<boolean>:
 * true = kulka doleciała (albo „Pomiń”), false = okno zamknięte przed wynikiem.
 */

const TAU = Math.PI * 2;
const SPIN_MS = 9000;
const MIN_POCKETS = 12;
const COLORS = { red: '#c8213f', black: '#1b1f3b', green: '#12805c', gold: '#ffd24d', wood: '#6b3520', paper: '#ffffff' };
const CONFETTI = ['#ffd24d', '#2cc5b3', '#ff7aa2', '#b3a3ff', '#6cbcff', '#ff9a4d', '#ffffff'];
const FONT = '"Bricolage Grotesque", "Segoe UI", system-ui, sans-serif';

const clamp = x => Math.max(0, Math.min(1, x));
const mod = (x, n) => ((x % n) + n) % n;

/** Dźwięki z Web Audio, bez plików. Włącza je dopiero stuknięcie (tak wymagają przeglądarki). */
class Sounds {
  constructor(on) {
    this.on = on;
  }

  tone(freq, { at = 0, length = 0.05, type = 'triangle', volume = 0.12 } = {}) {
    if (!this.on) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = this.context || new AudioContext();
    if (this.context.state === 'suspended') this.context.resume();
    const start = this.context.currentTime + at;
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(gain).connect(this.context.destination);
    osc.start(start);
    osc.stop(start + length);
  }

  tick() { this.tone(1500 + Math.random() * 500, { length: 0.03, type: 'square', volume: 0.04 }); }

  fanfare() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone(f, { at: i * 0.13, length: i === 5 ? 0.9 : 0.25 }));
  }

  close() { this.context?.close(); }
}

export class Roulette {
  constructor({ names, winner, sound = false, onSound = () => {} }) {
    this.winner = winner;
    // Mało osób: imiona powtarzają się na kole, żeby wyglądało jak prawdziwe.
    const once = [...names].sort(() => Math.random() - 0.5);
    this.pockets = Array.from({ length: Math.ceil(MIN_POCKETS / once.length) }, () => once).flat();
    this.step = TAU / this.pockets.length;
    const matching = this.pockets.flatMap((n, i) => (n === winner ? [i] : []));
    this.target = matching[Math.floor(Math.random() * matching.length)];
    this.sounds = new Sounds(sound);
    this.onSound = onSound;
    this.particles = [];
    this.done = false;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  play() {
    this.build();
    this.element.showModal();
    this.resize();
    this.wheelImage = this.drawWheel();
    this.startedAt = performance.now();
    if (this.calm) this.finish();
    else this.frame = requestAnimationFrame(t => this.loop(t));
    return new Promise(resolve => {
      this.element.addEventListener('close', () => {
        cancelAnimationFrame(this.frame);
        window.removeEventListener('resize', this.onResize);
        this.sounds.close();
        this.element.remove();
        resolve(this.done);
      });
    });
  }

  build() {
    this.element = document.createElement('dialog');
    this.element.className = 'roulette';
    this.element.setAttribute('aria-label', 'Ruletka Mikołajek');
    this.element.innerHTML = `
      <canvas class="roulette-sky" aria-hidden="true"></canvas>
      <div class="roulette-in">
        <p class="roulette-lead">Robisz prezent dla…</p>
        <canvas class="roulette-wheel" aria-hidden="true"></canvas>
        <p class="roulette-name" aria-hidden="true">&nbsp;</p>
        <p class="sr" role="status"></p>
        <div class="roulette-actions">
          <button type="button" class="btn-line" data-sound></button>
          <button type="button" class="btn-line" data-skip>Pomiń</button>
          <button type="button" class="btn-line" data-animate hidden>Pokaż animację</button>
          <button type="button" class="btn" data-done hidden>Zobacz dane do paczki</button>
        </div>
      </div>`;
    document.body.append(this.element);
    const q = s => this.element.querySelector(s);
    this.sky = q('.roulette-sky');
    this.canvas = q('.roulette-wheel');
    this.label = q('.roulette-name');
    this.status = q('[role=status]');
    this.soundButton = q('[data-sound]');
    this.skipButton = q('[data-skip]');
    this.doneButton = q('[data-done]');
    this.animateButton = q('[data-animate]');
    this.animateButton.addEventListener('click', () => this.animate());
    this.showSound();
    this.soundButton.addEventListener('click', () => {
      this.sounds.on = !this.sounds.on;
      this.onSound(this.sounds.on);
      this.showSound();
      this.sounds.tick();
    });
    this.skipButton.addEventListener('click', () => this.finish());
    this.doneButton.addEventListener('click', () => this.element.close());
    this.onResize = () => {
      this.resize();
      this.wheelImage = this.drawWheel();
      if (this.calm) this.drawScene(1, 0);
    };
    window.addEventListener('resize', this.onResize);
  }

  showSound() {
    this.soundButton.textContent = this.sounds.on ? 'Dźwięk: włączony' : 'Dźwięk: wyłączony';
    this.soundButton.setAttribute('aria-pressed', this.sounds.on);
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.size = this.canvas.clientWidth;
    this.canvas.width = this.canvas.height = Math.round(this.size * this.dpr);
    this.sky.width = Math.round(this.sky.clientWidth * this.dpr);
    this.sky.height = Math.round(this.sky.clientHeight * this.dpr);
  }

  /** System ma wyłączone animacje, ale ta osoba chce zobaczyć kręcenie. */
  animate() {
    this.calm = false;
    this.done = false;
    this.element.classList.remove('is-done');
    this.animateButton.hidden = this.doneButton.hidden = true;
    this.skipButton.hidden = false;
    this.skipButton.focus();
    this.startedAt = performance.now();
    this.frame = requestAnimationFrame(t => this.loop(t));
  }

  // ---------- ruch ----------

  /**
   * Położenie w chwili p (0…1). Kąt kulki względem koła zwalnia do środka wylosowanej
   * przegródki, a koło zatrzymuje się tak, żeby ta przegródka była na górze.
   */
  position(p) {
    const targetAngle = this.target * this.step;
    const wheel = -Math.PI / 2 - targetAngle - TAU * 2.5 * (1 - p) ** 2;
    const relative = targetAngle + TAU * 9 * (1 - p) ** 3;
    // Kulka: najpierw po bandzie, potem spada i coraz niżej podskakuje na przegródkach.
    const fall = clamp((p - 0.58) / 0.16);
    const hops = p > 0.74 && p < 0.96 ? Math.abs(Math.sin((p - 0.74) / 0.22 * Math.PI * 3)) * 0.07 * (1 - (p - 0.74) / 0.22) : 0;
    return { wheel, relative, radius: 0.885 - 0.4 * fall * fall + hops };
  }

  loop(now) {
    const p = clamp((now - this.startedAt) / SPIN_MS);
    if (!this.done) {
      const { relative } = this.position(p);
      const pocket = mod(Math.round(relative / this.step), this.pockets.length);
      if (pocket !== this.lastPocket) {
        this.lastPocket = pocket;
        this.label.textContent = this.pockets[pocket];
        if (p > 0.6) {
          this.sounds.tick();
          navigator.vibrate?.(6);
        } else if (pocket % 3 === 0) this.sounds.tick();
      }
      if (p >= 1) this.finish();
    }
    this.drawScene(this.done ? 1 : p, now);
    this.drawParticles();
    if (this.element.open) this.frame = requestAnimationFrame(t => this.loop(t));
  }

  finish() {
    if (this.done) return;
    this.done = true;
    this.label.textContent = this.winner;
    this.status.textContent = `Robisz prezent dla: ${this.winner}`;
    this.element.classList.add('is-done');
    this.skipButton.hidden = true;
    this.doneButton.hidden = false;
    this.doneButton.focus();
    this.sounds.fanfare();
    if (this.calm) {
      this.animateButton.hidden = false;
      return this.drawScene(1, 0);
    }
    navigator.vibrate?.([60, 50, 60, 50, 180]);
    this.burst();
  }

  // ---------- rysowanie ----------

  /** Koło rysowane raz do osobnego obrazka; w animacji tylko się obraca. */
  drawWheel() {
    const image = document.createElement('canvas');
    image.width = image.height = this.canvas.width;
    const c = image.getContext('2d');
    const R = image.width / 2;
    c.translate(R, R);
    const n = this.pockets.length;
    const circle = (r, fill, stroke, width = 0.008) => {
      c.beginPath();
      c.arc(0, 0, r * R, 0, TAU);
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = width * R; c.stroke(); }
    };
    for (let i = 0; i < n; i++) {
      const from = (i - 0.5) * this.step;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, 0.83 * R, from, from + this.step);
      c.closePath();
      // Przy nieparzystej liczbie jedna przegródka jest zielona, jak zero.
      c.fillStyle = n % 2 && i === 0 ? COLORS.green : i % 2 ? COLORS.red : COLORS.black;
      c.fill();
      c.strokeStyle = COLORS.gold;
      c.lineWidth = 0.008 * R;
      c.stroke();
    }
    c.fillStyle = COLORS.paper;
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    const fontSize = Math.min(0.085, this.step * 0.4) * R;
    const width = 0.255 * R;
    this.pockets.forEach((name, i) => {
      c.save();
      c.rotate(i * this.step);
      // Długie imię: najpierw mniejsza czcionka, dopiero potem ucięcie.
      c.font = `700 ${fontSize}px ${FONT}`;
      const scale = Math.max(0.55, Math.min(1, 0.97 * width / c.measureText(name).width));
      c.font = `700 ${fontSize * scale}px ${FONT}`;
      c.fillText(this.fit(c, name, width), 0.81 * R, 0);
      c.restore();
    });
    // Rowek na kulkę i środek koła.
    c.beginPath();
    c.arc(0, 0, 0.54 * R, 0, TAU);
    c.arc(0, 0, 0.43 * R, 0, TAU, true);
    c.fillStyle = 'rgba(0, 0, 0, 0.28)';
    c.fill();
    circle(0.54, null, COLORS.gold);
    const bowl = c.createRadialGradient(0, 0, 0, 0, 0, 0.43 * R);
    bowl.addColorStop(0, '#a85c36');
    bowl.addColorStop(1, COLORS.wood);
    circle(0.43, bowl, COLORS.gold, 0.012);
    for (let i = 0; i < 4; i++) {
      c.save();
      c.rotate(i * TAU / 4);
      c.fillStyle = COLORS.gold;
      c.fillRect(0, -0.018 * R, 0.3 * R, 0.036 * R);
      c.beginPath();
      c.arc(0.31 * R, 0, 0.038 * R, 0, TAU);
      c.fill();
      c.restore();
    }
    circle(0.13, COLORS.gold, COLORS.black, 0.012);
    circle(0.06, COLORS.paper, COLORS.black, 0.01);
    return image;
  }

  fit(c, name, width) {
    if (c.measureText(name).width <= width) return name;
    let letters = [...name];
    while (letters.length > 1 && c.measureText(letters.join('') + '…').width > width) letters = letters.slice(0, -1);
    return letters.join('') + '…';
  }

  drawScene(p, now) {
    const c = this.canvas.getContext('2d');
    const R = this.canvas.width / 2;
    const { wheel, relative, radius } = this.position(p);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, R * 2, R * 2);
    c.translate(R, R);
    // Banda z migającymi żarówkami.
    c.beginPath();
    c.arc(0, 0, 0.985 * R, 0, TAU);
    c.fillStyle = COLORS.wood;
    c.fill();
    c.strokeStyle = COLORS.black;
    c.lineWidth = 0.014 * R;
    c.stroke();
    const bulbs = 32;
    const phase = Math.floor(now / (this.done ? 220 : 130));
    for (let i = 0; i < bulbs; i++) {
      const lit = this.done ? (i + phase) % 2 === 0 : (i + phase) % 4 === 0;
      const a = i * TAU / bulbs;
      c.beginPath();
      c.arc(Math.cos(a) * 0.945 * R, Math.sin(a) * 0.945 * R, 0.017 * R, 0, TAU);
      c.fillStyle = lit ? '#fff3b0' : '#a87423';
      c.fill();
    }
    c.save();
    c.rotate(wheel);
    c.drawImage(this.wheelImage, -R, -R);
    if (this.done) {
      c.beginPath();
      c.arc(0, 0, 0.83 * R, (this.target - 0.5) * this.step, (this.target + 0.5) * this.step);
      c.arc(0, 0, 0.43 * R, (this.target + 0.5) * this.step, (this.target - 0.5) * this.step, true);
      c.closePath();
      c.strokeStyle = COLORS.paper;
      c.lineWidth = 0.022 * R;
      c.stroke();
    }
    c.restore();
    const angle = wheel + relative;
    const x = Math.cos(angle) * radius * R, y = Math.sin(angle) * radius * R;
    const ball = c.createRadialGradient(x - 0.012 * R, y - 0.012 * R, 0, x, y, 0.036 * R);
    ball.addColorStop(0, '#ffffff');
    ball.addColorStop(1, '#b9bdd4');
    c.beginPath();
    c.arc(x, y, 0.034 * R, 0, TAU);
    c.fillStyle = ball;
    c.fill();
    c.strokeStyle = COLORS.black;
    c.lineWidth = 0.007 * R;
    c.stroke();
  }

  // ---------- konfetti i śnieg ----------

  burst() {
    const w = this.sky.width, h = this.sky.height, d = this.dpr;
    for (let i = 0; i < 170; i++) {
      const left = i % 2 === 0;
      this.particles.push({
        x: left ? 0 : w, y: h * 0.75,
        vx: (left ? 1 : -1) * (3 + Math.random() * 11) * d, vy: -(8 + Math.random() * 13) * d,
        size: (5 + Math.random() * 6) * d, spin: Math.random() * TAU, color: CONFETTI[i % CONFETTI.length],
      });
    }
    for (let i = 0; i < 70; i++) {
      this.particles.push({ snow: true, x: Math.random() * w, y: -Math.random() * h, vy: (0.8 + Math.random() * 1.6) * d, size: (1.5 + Math.random() * 3) * d, spin: Math.random() * TAU });
    }
  }

  drawParticles() {
    if (!this.particles.length) return;
    const c = this.sky.getContext('2d');
    const { width, height } = this.sky;
    c.clearRect(0, 0, width, height);
    for (const p of this.particles) {
      p.spin += p.snow ? 0.02 : 0.15;
      if (p.snow) {
        p.x += Math.sin(p.spin) * 0.5 * this.dpr;
        p.y += p.vy;
        if (p.y > height) p.y = -10; // śnieg pada, dopóki okno jest otwarte
        c.beginPath();
        c.arc(p.x, p.y, p.size, 0, TAU);
        c.fillStyle = 'rgba(255, 255, 255, 0.8)';
        c.fill();
        continue;
      }
      p.vx *= 0.985;
      p.vy = Math.min(p.vy + 0.32 * this.dpr, 4 * this.dpr);
      p.x += p.vx;
      p.y += p.vy;
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.spin);
      c.fillStyle = p.color;
      c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * Math.max(0.2, Math.abs(Math.cos(p.spin * 1.7))));
      c.restore();
    }
    this.particles = this.particles.filter(p => p.snow || p.y < height + 20);
  }
}
