const TAU = Math.PI * 2;
const CONFETTI = ['#d11a76', '#ffffff', '#0e3a47', '#ffe14d', '#ff9cc4'];
const mod = (x, n) => ((x % n) + n) % n;

/** Konfetti i śnieg na osobnym płótnie za maszyną i przed nią. */
export class Flakes {
  constructor(canvas) {
    this.canvas = canvas;
    this.confetti = [];
    this.resize();
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = this.canvas.width = Math.round(this.canvas.clientWidth * this.dpr);
    this.h = this.canvas.height = Math.round(this.canvas.clientHeight * this.dpr);
    this.snow = Array.from({ length: Math.round(Math.min(90, this.canvas.clientWidth / 9)) }, () => ({
      x: Math.random() * this.w, y: Math.random() * this.h, near: Math.random() ** 2, phase: Math.random() * TAU,
    }));
  }

  burst() {
    for (let i = 0; i < 170; i++) {
      const left = i % 2 === 0;
      this.confetti.push({
        x: left ? 0 : this.w, y: this.h * 0.7, round: i % 3 === 0,
        vx: (left ? 1 : -1) * (2 + Math.random() * 12) * this.dpr, vy: -(8 + Math.random() * 14) * this.dpr,
        size: (6 + Math.random() * 7) * this.dpr, spin: Math.random() * TAU, color: CONFETTI[i % CONFETTI.length],
      });
    }
  }

  draw(dt) {
    const c = this.canvas.getContext('2d');
    const k = dt / 16.7;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    for (const f of this.snow) {
      f.phase += dt * 0.0012;
      f.x = mod(f.x + Math.sin(f.phase) * 0.02 * dt * this.dpr, this.w);
      f.y = mod(f.y + (0.018 + 0.05 * f.near) * dt * this.dpr, this.h);
      c.beginPath();
      c.arc(f.x, f.y, (0.8 + 2.4 * f.near) * this.dpr, 0, TAU);
      c.fillStyle = `rgba(255, 255, 255, ${0.45 + 0.5 * f.near})`;
      c.fill();
    }
    for (const p of this.confetti) {
      p.spin += 0.14 * k;
      p.vx *= 0.985 ** k;
      p.vy = Math.min(p.vy + 0.3 * this.dpr * k, 3.5 * this.dpr);
      p.x += p.vx * k;
      p.y += p.vy * k;
      const flip = Math.max(0.15, Math.abs(Math.cos(p.spin * 1.7)));
      c.setTransform(1, 0, 0, 1, p.x, p.y);
      c.rotate(p.round ? 0 : p.spin);
      c.fillStyle = p.color;
      c.beginPath();
      if (p.round) c.ellipse(0, 0, p.size * 0.7 * flip, p.size * 0.7, 0, 0, TAU);
      else c.rect(-p.size / 2, -p.size * flip / 4, p.size, p.size * flip / 2);
      c.fill();
    }
    this.confetti = this.confetti.filter(p => p.y < this.h + 20);
  }
}
