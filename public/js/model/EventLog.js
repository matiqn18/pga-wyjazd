/**
 * Historia po stronie przeglądarki: ze stanem przychodzi tylko jej koniec, a starsze porcje
 * dochodzą na żądanie. Zdarzenia mają stałe numery (od 0), więc nowy koniec zastępuje to,
 * co się z nim pokrywa.
 */
export class EventLog {
  constructor() {
    this.items = [];
    this.from = 0; // numer pierwszego wczytanego zdarzenia
  }

  /** Koniec historii ze stanu; `total` = ile zdarzeń jest w całości. */
  update(latest, total) {
    const start = total - latest.length;
    const older = start - this.from;
    const joins = older >= 0 && older <= this.items.length;
    this.items = joins ? [...this.items.slice(0, older), ...latest] : [...latest];
    if (!joins) this.from = start; // luka albo historia przywrócona z kopii: starsze trzeba dobrać od nowa
  }

  /** Dokłada starszą porcję; spóźnioną (nie przylega do wczytanych) pomija. */
  prepend({ from, events }) {
    if (from + events.length !== this.from) return;
    this.items = [...events, ...this.items];
    this.from = from;
  }
}
