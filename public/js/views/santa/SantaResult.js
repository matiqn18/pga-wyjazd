import { esc } from '../../core/dom.js';
import { avatar } from '../../ui/components.js';
import { pickGame } from '../../ui/GamePicker.js';
import { Plinko } from '../../ui/Plinko.js';
import { Roulette } from '../../ui/Roulette.js';
import { SlotMachine } from '../../ui/SlotMachine.js';
import { SantaPart } from './SantaPart.js';

/** Gry odkrywające los; klucze jak w GamePicker. */
const GAMES = { ruletka: Roulette, bandyta: SlotMachine, plinko: Plinko };

/** Własny los po losowaniu: odszyfrowanie, gra, karta z danymi do paczki. */
export class SantaResult extends SantaPart {
  constructor(view) {
    super(view);
    this.revealed = null;    // odszyfrowany los (tylko w pamięci, do „Ukryj”)

    view.on('click', '[data-santa-reveal]', () => this.reveal());
    view.on('click', '[data-santa-spin]', () => this.spin());
    view.on('click', '[data-santa-hide]', () => { this.revealed = null; this.view.render(); });
  }

  /** Karta z losem albo zaproszenie do gry. */
  box() {
    if (this.revealed) return this.card(this.revealed);
    if (this.wasSpun) {
      return `<div class="santa-box santa-ok"><span><strong>Twój los jest już znany.</strong> Otwórz go, gdy nikt nie patrzy ci przez ramię.</span>
        <button type="button" class="btn" data-santa-reveal>Pokaż, komu robisz prezent</button>
        <button type="button" class="btn-line" data-santa-spin>Zagraj jeszcze raz</button></div>`;
    }
    return `<div class="santa-box santa-ok santa-spin">
      <span><strong>Los czeka.</strong> Odkryj jeden z trzech biletów i zagraj w to, co wypadnie. Najlepiej, gdy nikt nie patrzy ci przez ramię.</span>
      <button type="button" class="btn" data-santa-spin>Zagraj o swój los</button></div>`;
  }

  card(r) {
    const copy = (value, label) => `<button type="button" class="mini" data-copy="${esc(value)}" data-copy-label="${esc(label)}">Kopiuj</button>`;
    const row = (label, value, extra = '') => (value ? `<dt>${label}</dt><dd><span>${value}</span>${extra}</dd>` : '');
    const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`Paczkomat ${r.locker} ${r.lockerAddress || ''}`)}`;
    return `<div class="santa-card">
      <p class="where-hint">Robisz prezent dla</p>
      <h3>${avatar(r.name, { big: true })} ${esc(r.name)}</h3>
      <dl>
        ${row('Na paczkę', esc(r.fullName))}
        ${row('Telefon', `<a href="tel:${esc(r.phone.replace(/\s/g, ''))}">${esc(r.phone)}</a>`, copy(r.phone.replace(/\s/g, ''), 'Telefon'))}
        ${row('E-mail', esc(r.email), copy(r.email, 'E-mail'))}
        ${row('Paczkomat', `<strong>${esc(r.locker)}</strong>${r.lockerAddress ? `<small>${esc(r.lockerAddress)} · <a href="${esc(map)}" target="_blank" rel="noopener">mapa</a></small>` : ''}`, copy(r.locker, 'Kod paczkomatu'))}
        ${row('Wskazówka', esc(r.wish))}
      </dl>
      <button type="button" class="mini" data-santa-hide>Ukryj</button>
    </div>`;
  }

  /** Odszyfrowuje własny los (z obecnym imieniem osoby); null, gdy się nie da (z komunikatem). */
  async openMine() {
    if (!this.view.mine?.box) {
      this.view.mineFor = '';
      this.view.render();
      this.app.toast.show('Wczytuję los, spróbuj za chwilę.');
      return null;
    }
    try {
      const mine = await (await this.view.keys.myKey()).open(this.view.mine.box);
      const key = this.view.receiverKey(mine, this.santa.drawnAt);
      const person = this.model.people.find(p => p.key === key);
      return { ...mine, key, name: person ? person.name : mine.name };
    } catch {
      this.app.toast.show('Ten klucz nie otwiera losu. Poproś o cofnięcie losowania i zapisz się jeszcze raz.');
      return null;
    }
  }

  async reveal() {
    const mine = await this.openMine();
    if (!mine) return;
    this.revealed = mine;
    this.view.render();
  }

  /** Czy ta osoba grała już o swój los po tym losowaniu (na tym urządzeniu). */
  get wasSpun() {
    return this.app.prefs.get('mikolaj-ruletka-' + this.model.me) === String(this.santa.drawnAt);
  }

  /** Wylosowana gra z pozostałymi osobami; wynik jest odszyfrowany w przeglądarce wcześniej. */
  async spin() {
    if (this.spinning) return;
    this.spinning = true;
    try {
      const mine = await this.openMine();
      if (!mine) return;
      const m = this.model;
      const { drawnAt } = this.santa;
      const winner = mine.name;
      const names = this.santa.people.filter(p => p.key !== m.me).map(p => m.nameOf(p.key));
      if (!names.includes(winner)) names.push(winner);
      const game = await pickGame();
      if (!game) return;
      const finished = await new GAMES[game]({
        names,
        winner,
        sound: this.app.prefs.get('mikolaj-dzwiek') === 'tak',
        onSound: on => this.app.prefs.set('mikolaj-dzwiek', on ? 'tak' : 'nie'),
      }).play();
      // W trakcie kręcenia ktoś mógł cofnąć losowanie albo zmienić osobę.
      if (!finished || this.santa.drawnAt !== drawnAt || this.model.me !== m.me) return;
      this.app.prefs.set('mikolaj-ruletka-' + m.me, String(drawnAt));
      this.revealed = mine;
      this.view.render();
    } finally {
      this.spinning = false;
    }
  }
}
