import { $, esc } from '../../core/dom.js';
import { distanceText, metres } from '../../core/format.js';
import { SantaKey } from '../../core/SantaKey.js';
import { SantaPart } from './SantaPart.js';
import { amountText } from './amountText.js';

const CONTACT_FIELDS = ['phone', 'fullName', 'email', 'locker', 'lockerAddress', 'wish'];

/** Formularz zapisu: dane do paczki, wyszukiwarka paczkomatów, kwota i pytanie o poprzedni los. */
export class SantaSignup extends SantaPart {
  constructor(view) {
    super(view);
    this.form = $('#santa-form');
    this.chosen = $('#santa-locker-chosen');
    this.results = $('#santa-locker-results');
    this.lockerQuery = $('#santa-locker-q');
    this.formOwner = '';     // czyj formularz jest na ekranie (zmiana osoby = czysty formularz)
    this.filledFor = '';     // dla kogo formularz jest już wypełniony danymi z serwera

    view.onSubmit(this.form, () => this.save());
    view.on('click', '#santa-locker-search', () => this.searchLockers({ q: this.lockerQuery.value }));
    view.on('click', '#santa-locker-near', () => this.searchNear());
    view.on('click', '[data-locker]', el => this.chooseLocker(el.dataset.locker, el.dataset.address));
    view.on('click', '[data-santa-leave]', () => this.leave());
    this.lockerQuery.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      this.searchLockers({ q: this.lockerQuery.value });
    });
  }

  /** Wypełnia formularz zapisanymi danymi (raz na osobę, żeby nie nadpisywać tego, co ktoś wpisuje). */
  fillForm() {
    const me = this.model.me;
    const contact = this.view.mine?.contact;
    if (this.formOwner !== me) {
      this.formOwner = me;
      this.filledFor = '';
      this.setContact({});
      this.form.elements.amount.value = '';
    }
    if (!contact || this.filledFor === me) return;
    this.filledFor = me;
    this.setContact(contact);
    this.form.elements.amount.value = amountText(this.view.mine.amount);
  }

  setContact(contact) {
    for (const name of CONTACT_FIELDS) this.form.elements[name].value = contact[name] || '';
  }

  /** Pytanie o poprzedni los – tylko gdy nie da się go odczytać kluczem. */
  renderLast() {
    const box = $('#santa-last');
    box.hidden = !this.view.inLast || !this.view.mine;
    if (box.hidden) return;
    $('#santa-last-auto').hidden = !this.view.lastReceiver;
    $('#santa-last-pick').hidden = Boolean(this.view.lastReceiver);
    const m = this.model;
    const select = $('#santa-avoid');
    const html = '<option value="">Wybierz…</option>' + this.santa.last.people.filter(k => k !== m.me)
      .map(k => `<option value="${esc(k)}">${esc(m.nameOf(k))}</option>`).join('') + '<option value="?">Nie pamiętam albo nie ma na liście</option>';
    const signature = this.view.mineFor + html;
    if (select.dataset.for === signature) return;
    select.dataset.for = signature;
    select.innerHTML = html;
    select.value = this.view.mine.joined ? this.view.mine.avoid || '?' : '';
  }

  renderChosen() {
    const f = this.form.elements;
    this.chosen.innerHTML = f.locker.value
      ? `<strong>${esc(f.locker.value)}</strong> ${esc(f.lockerAddress.value)}`
      : '<span class="muted">Nie wybrano. Wyszukaj poniżej i stuknij paczkomat.</span>';
  }

  // ---------- paczkomaty ----------

  async searchLockers(params, from = null) {
    if (!params.lat && String(params.q || '').trim().length < 2) {
      this.results.innerHTML = '<p class="muted">Wpisz kod paczkomatu, kod pocztowy albo miasto.</p>';
      return;
    }
    this.results.innerHTML = '<p class="muted">Szukam…</p>';
    try {
      const { items } = await this.app.api.lockers(params);
      this.results.innerHTML = items.map(p => this.lockerRow(p, from)).join('') || '<p class="muted">Nic nie znaleziono.</p>';
    } catch (e) {
      // Bez wyszukiwarki da się wybrać paczkomat po samym kodzie.
      const code = String(params.q || '').trim().toUpperCase();
      const manual = /^[A-Z0-9-]{4,16}$/.test(code)
        ? `<button type="button" class="santa-locker" data-locker="${esc(code)}" data-address=""><strong>${esc(code)}</strong><span>Użyj tego kodu bez sprawdzania</span></button>`
        : '';
      this.results.innerHTML = `<p class="error">${esc(e.message)}</p>${manual}`;
    }
  }

  lockerRow(p, from) {
    const where = [p.address, p.desc].filter(Boolean).join(' · ');
    const distance = from && p.lat ? `<small>${esc(distanceText(metres(from, { lat: p.lat, lng: p.lng })))}</small>` : '';
    return `<button type="button" class="santa-locker" data-locker="${esc(p.code)}" data-address="${esc(p.address)}">
      <strong>${esc(p.code)}</strong><span>${esc(where)}${p.operating ? '' : ' · nie działa'}</span>${distance}</button>`;
  }

  searchNear() {
    if (!navigator.geolocation) return this.app.toast.show('Ta przeglądarka nie podaje lokalizacji.');
    this.results.innerHTML = '<p class="muted">Ustalam, gdzie jesteś…</p>';
    navigator.geolocation.getCurrentPosition(
      pos => {
        const from = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        this.searchLockers(from, from);
      },
      err => {
        this.results.innerHTML = `<p class="error">${err.code === 1 ? 'Brak zgody na lokalizację.' : 'Nie udało się ustalić lokalizacji.'} Wpisz miasto albo kod pocztowy.</p>`;
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 },
    );
  }

  chooseLocker(code, address) {
    this.form.elements.locker.value = code;
    this.form.elements.lockerAddress.value = address || '';
    this.results.innerHTML = '';
    this.lockerQuery.value = '';
    this.renderChosen();
  }

  // ---------- akcje ----------

  async save() {
    if (!this.app.requireName()) return;
    const f = this.form.elements;
    if (!f.locker.value) return this.app.toast.show('Wybierz paczkomat.');
    if (this.view.inLast && !this.view.mine) return this.app.toast.show('Wczytuję twoje dane, spróbuj za chwilę.');
    const avoid = this.view.inLast ? this.view.lastReceiver || $('#santa-avoid').value : '';
    if (this.view.inLast && !avoid) return this.app.toast.show('Zaznacz, komu robisz prezent w poprzednich Mikołajkach.');
    const contact = Object.fromEntries(CONTACT_FIELDS.map(n => [n, f[n].value]));
    const joined = this.santa.people.some(p => p.key === this.model.me);
    let key;
    try {
      key = (await this.view.keys.myKey()) || (await SantaKey.generate());
    } catch {
      return this.app.toast.show('Nie udało się utworzyć klucza w tej przeglądarce.');
    }
    // Klucz zapisujemy przed wysłaniem: gdy zginie odpowiedź serwera, zapis i tak da się otworzyć i powtórzyć.
    if (!this.view.keys.storeCode(key.code) && !joined
      && prompt('Ta przeglądarka nie zapamięta twojego klucza. Skopiuj ten link i zachowaj go, bo tylko nim otworzysz swój los:', this.view.keys.linkFor(key.code)) === null) return;
    const saved = await this.app.send('santaJoin', { pub: key.publicKey, token: await key.token(), contact, amount: f.amount.value, avoid });
    if (!saved) return;
    this.filledFor = this.model.me;
    this.view.mineFor = '';
    if (!joined) this.view.keys.keyOpen = true;
    this.view.render();
    this.app.toast.show(joined ? 'Zapisano zmiany.' : 'Jesteś na liście. Zachowaj link z kluczem.');
  }

  async leave() {
    if (!confirm('Wypisać się z Mikołajek?')) return;
    const key = await this.view.keys.myKey();
    if (key) this.app.send('santaLeave', { token: await key.token() });
  }
}
