/** Dźwięki z Web Audio, bez plików. Włącza je dopiero stuknięcie (tak wymagają przeglądarki). */
export class Sounds {
  constructor(on) {
    this.on = on;
  }

  tone(freq, { at = 0, length = 0.05, type = 'triangle', volume = 0.12 } = {}) {
    if (!this.on) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = this.context || new AudioContext();
    if (this.context.state === 'suspended') this.context.resume().catch(() => {}); // okno mogło się już zamknąć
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
