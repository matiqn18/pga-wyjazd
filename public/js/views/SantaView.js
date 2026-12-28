import { $, esc, keyOf } from '../core/dom.js';
import { distanceText, metres, osoby, shortTime, zl } from '../core/format.js';
import { SantaKey } from '../core/SantaKey.js';
import { avatar } from '../ui/components.js';
import { Roulette } from '../ui/Roulette.js';
import { View } from './View.js';

const LINK = /#?mikolaj=(.+)\.([A-Za-z0-9_-]{128})$/;
const CONTACT_FIELDS = ['phone', 'fullName', 'email', 'locker', 'lockerAddress', 'wish'];
/** Grosze → tekst do pola formularza: „45,50” albo „50”. */
const amountText = grosze => (grosze ? (grosze / 100).toFixed(grosze % 100 ? 2 : 0).replace('.', ',') : '');

/**
 * Zakładka „Mikołajki”: zapis z danymi do paczki (telefon, paczkomat), losowanie
 * i podgląd własnego losu. Los otwiera tylko klucz zapisany w tej przeglądarce
 * (szczegóły w core/SantaKey.js i src/domain/Santa.js).
 *
 * Formularze są w HTML na stałe (przerysowanie nie kasuje wpisanego tekstu);
 * render() tylko je pokazuje, chowa i wypełnia.
 */
export class SantaView extends View {
  constructor(app) {
    super(app, 'mikolaj');
    this.summary = $('#santa-summary');
    this.status = $('#santa-status');
    this.form = $('#santa-form');
    this.restore = $('#santa-restore');
    this.people = $('#santa-people');
    this.count = $('#santa-count');
    this.chosen = $('#santa-locker-chosen');
    this.results = $('#santa-locker-results');
    this.lockerQuery = $('#santa-locker-q');

    this.mine = null;        // odpowiedź /api/santa/mine dla `mineFor`
    this.mineFor = '';
    this.formOwner = '';     // czyj formularz jest na ekranie (zmiana osoby = czysty formularz)
    this.filledFor = '';     // dla kogo formularz jest już wypełniony danymi z serwera
    this.revealed = null;    // odszyfrowany los (tylko w pamięci, do „Ukryj”)
    this.keyOpen = false;    // rozwinięty blok z linkiem do klucza
    this.lastReceiver = '';  // kogo ta osoba miała w poprzedniej edycji (odczytane kluczem z tego urządzenia)
    this.amounts = null;     // kwoty dla admina, dla wersji stanu `amountsFor`
    this.amountsFor = '';
    this.limitDraft = null;  // limit wpisywany przez admina (przerysowanie go nie kasuje)

    this.importFromLink();
    // Link wklejony w kartę, w której strona już jest otwarta: zmienia się tylko #.
    window.addEventListener('hashchange', () => { if (this.importFromLink()) this.app.show('mikolaj'); });
    this.onSubmit(this.form, () => this.save());
    this.onSubmit(this.restore, () => this.useCode($('#santa-code').value));
    this.on('click', '#santa-locker-search', () => this.searchLockers({ q: this.lockerQuery.value }));
    this.on('click', '#santa-locker-near', () => this.searchNear());
    this.on('click', '[data-locker]', el => this.chooseLocker(el.dataset.locker, el.dataset.address));
    this.on('click', '[data-santa-leave]', () => this.leave());
    this.on('click', '[data-santa-draw]', () => this.draw());
    this.on('click', '[data-santa-undraw]', () => this.undraw());
    this.on('click', '[data-santa-remove]', el => this.remove(el.dataset.santaRemove));
    this.on('click', '[data-santa-exclude]', () => this.exclude($('#santa-ex-a').value, $('#santa-ex-b').value));
    this.on('click', '[data-santa-include]', el => this.app.send('santaInclude', { a: el.dataset.santaInclude, b: el.dataset.other }));
    this.on('click', '[data-santa-reveal]', () => this.reveal());
    this.on('click', '[data-santa-spin]', () => this.spin());
    this.on('click', '[data-santa-limit]', () => this.setLimit());
    this.on('click', '[data-santa-new]', () => this.newEdition());
    this.on('input', '#santa-limit', el => { this.limitDraft = el.value; });
    this.on('click', '[data-santa-hide]', () => { this.revealed = null; this.render(); });
    this.on('click', '[data-copy]', el => this.copy(el.dataset.copy, el.dataset.copyLabel));
    this.lockerQuery.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      this.searchLockers({ q: this.lockerQuery.value });
    });
    // „toggle” nie wypływa w górę, więc łapiemy go w fazie przechwytywania.
    this.root.addEventListener('toggle', e => { if (e.target.matches('.santa-key')) this.keyOpen = e.target.open; }, true);
  }

  get santa() {
    return this.app.state.santa;
  }

  // ---------- klucz na tym urządzeniu ----------

  storedCode(key = this.model.me) {
    if (!key) return '';
    const own = this.app.prefs.get('mikolaj-' + key);
    if (own) return own;
    // Po zmianie imienia przez admina klucz leży pod starym kluczem osoby.
    const old = Object.entries(this.app.state?.aliases || {}).find(([from, to]) => to === key && this.app.prefs.get('mikolaj-' + from));
    return old ? this.app.prefs.get('mikolaj-' + old[0]) : '';
  }

  storeCode(code, key = this.model.me) {
    this.app.prefs.set('mikolaj-' + key, code);
  }

  async myKey() {
    const code = this.storedCode();
    return code ? SantaKey.fromCode(code) : null;
  }

  linkFor(code) {
    return `${location.origin}/#mikolaj=${encodeURIComponent(this.app.identity.name)}.${code}`;
  }

  /**
   * Link z kluczem (#mikolaj=Imię.kod): zapisuje klucz i otwiera tę zakładkę. Fragment nie trafia na serwer.
   * Zwraca true, gdy w adresie był klucz.
   */
  importFromLink() {
    const m = location.hash.match(LINK);
    if (!m) return false;
    history.replaceState(null, '', location.pathname + location.search);
    const name = decodeURIComponent(m[1]);
    if (!this.app.identity.known) this.app.identity.set(name);
    this.storeCode(m[2], keyOf(name));
    this.app.prefs.set('widok', 'mikolaj');
    this.app.toast.show(`Klucz Mikołajek (${name}) zapisany na tym urządzeniu.`);
    return true;
  }

  // ---------- rysowanie ----------

  render() {
    if (!SantaKey.supported) {
      this.summary.textContent = 'Mikołajki działają tylko na stronie z https (szyfrowanie w przeglądarce).';
      this.form.hidden = this.restore.hidden = true;
      return;
    }
    const m = this.model;
    const s = this.santa;
    const drawn = Boolean(s.drawnAt);
    const joined = s.people.some(p => p.key === m.me);
    const code = this.storedCode();
    this.syncMine(joined, drawn, code);
    this.syncAmounts();
    const keyWrong = this.mine?.joined && this.mine.keyOk === false;
    const hasKey = Boolean(code) && !keyWrong;

    this.summary.textContent = (drawn
      ? `Losowanie: ${shortTime(s.drawnAt)}, ${osoby(s.people.length)}. Każda osoba widzi tylko swój los.`
      : 'Zapisz się z danymi do paczki. Po losowaniu każda osoba zobaczy, komu robi prezent i gdzie go wysłać. Strona pokaże wynik tylko tobie, admin też go tu nie zobaczy. Serwer zapamięta, kto komu robi prezent, tylko po to, żeby w kolejnej edycji nikt nie miał tej samej osoby.')
      + (s.limit
        ? ` Limit na prezent: ${zl(s.limit)} (bez kosztów wysyłki i bez dodatków zrobionych ręcznie).`
        : ' Limit na prezent ustali admin, gdy wszyscy podadzą swoje kwoty.');

    this.form.hidden = drawn || (joined && !hasKey);
    this.restore.hidden = !joined || hasKey;
    $('#santa-form-title').textContent = joined ? 'Twoje dane do paczki' : 'Zapisz się';
    $('#santa-submit').textContent = joined ? 'Zapisz zmiany' : 'Zapisz się do losowania';
    this.fillForm();
    this.renderLast();

    this.setHtml(this.status, [
      this.myStatus(joined, drawn, hasKey),
      joined && hasKey ? this.keyBox() : '',
      this.organizerBox(drawn),
    ].join(''));
    this.count.textContent = s.people.length ? `(${s.people.length})` : '';
    this.setHtml(this.people, s.people.map(p => this.personRow(p, drawn)).join('') || '<p class="muted">Nikt się jeszcze nie zapisał.</p>');
    this.renderChosen();
  }

  /** Podmienia HTML tylko przy zmianie, żeby nie zwijać otwartych bloków przy odpytywaniu. */
  setHtml(element, html) {
    if (element.dataset.html !== html) {
      element.innerHTML = html;
      element.dataset.html = html;
    }
  }

  myStatus(joined, drawn, hasKey) {
    if (!joined) {
      return drawn ? '<div class="santa-box"><strong>Losowanie już było.</strong> Nie ma cię na liście.</div>' : '';
    }
    if (!hasKey) return '';
    if (!drawn) {
      const todo = this.mine?.keyOk && !this.mine.amount ? ' <strong>Dopisz jeszcze, ile możesz wydać na prezent.</strong>' : '';
      return `<div class="santa-box santa-ok"><span><strong>Jesteś na liście.</strong> Do losowania możesz zmieniać swoje dane.${todo}</span>
        <button type="button" class="mini" data-santa-leave>Wypisz się</button></div>`;
    }
    if (this.revealed) return this.card(this.revealed);
    if (this.wasSpun) {
      return `<div class="santa-box santa-ok"><span><strong>Twój los jest już znany.</strong> Otwórz go, gdy nikt nie patrzy ci przez ramię.</span>
        <button type="button" class="btn" data-santa-reveal>Pokaż, komu robisz prezent</button>
        <button type="button" class="btn-line" data-santa-spin>Zakręć jeszcze raz</button></div>`;
    }
    return `<div class="santa-box santa-ok santa-spin">
      <span><strong>Los czeka na kole ruletki.</strong> Zakręć, gdy nikt nie patrzy ci przez ramię.</span>
      <button type="button" class="btn" data-santa-spin>Zakręć ruletką</button></div>`;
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

  keyBox() {
    const link = this.linkFor(this.storedCode());
    return `<details class="history santa-key" ${this.keyOpen ? 'open' : ''}>
      <summary>Klucz do twojego losu</summary>
      <p class="where-hint">Los otworzysz tylko tym kluczem. Jest zapisany w tej przeglądarce. Zachowaj link z kluczem (np. wyślij go sobie w prywatnej wiadomości): na innym telefonie albo po wyczyszczeniu przeglądarki otworzysz nim swój los. Nikomu go nie pokazuj.</p>
      <button type="button" class="btn-line" data-copy="${esc(link)}" data-copy-label="Link z kluczem">Skopiuj link z kluczem</button>
    </details>`;
  }

  /** Bez ADMIN_PASSWORD losuje każdy; z nim – tylko admin. */
  organizerBox(drawn) {
    const { admin, adminEnabled } = this.app.state;
    if (adminEnabled && !admin) return '';
    const n = this.santa.people.length;
    if (drawn) {
      return `<div class="santa-box santa-admin"><span>Ktoś zgubił klucz? Cofnij losowanie, usuń tę osobę, niech zapisze się jeszcze raz, i losuj od nowa.</span>
        <button type="button" class="mini" data-santa-undraw>Cofnij losowanie</button></div>${this.exclusionsBox(true)}
        <div class="santa-box santa-admin"><span><strong>Kolejny rok?</strong> Nowa edycja zaczyna zapisy od zera i pamięta stare losy, żeby nikt nie miał drugi raz tej samej osoby.</span>
        <button type="button" class="mini" data-santa-new>Zacznij nową edycję</button></div>`;
    }
    const ready = n >= 3 && this.santa.limit;
    const text = n < 3 ? 'Do losowania potrzeba co najmniej 3 osób.'
      : ready ? `Gdy wszyscy się zapiszą: losowanie dla ${osoby(n)}.` : 'Przed losowaniem ustal limit na prezent.';
    const last = this.santa.last
      ? '<label class="santa-check"><input type="checkbox" id="santa-avoid-last" checked> Nikt nie losuje tej samej osoby co w poprzedniej edycji</label>' : '';
    return `${this.limitBox()}${this.exclusionsBox(false)}<div class="santa-box santa-admin"><span>${text}</span>
      <button type="button" class="btn" data-santa-draw ${ready ? '' : 'disabled'}>Losuj</button>${last}</div>`;
  }

  /** Kwoty od wszystkich (tylko admin) i wspólny limit, podpowiadany z najniższej. */
  limitBox() {
    const { limit } = this.santa;
    const rows = this.amounts || [];
    const given = rows.filter(r => r.amount);
    const lowest = given.length ? given[0].amount : null;
    const list = rows.map(r => {
      const name = this.model.nameOf(r.key);
      return `<li>${avatar(name)}<span>${esc(name)}${r.lastUnknown ? ' <small>nie pamięta poprzedniego losu</small>' : ''}</span>
        <strong class="${r.amount && r.amount === lowest ? 'santa-lowest' : ''}">${r.amount ? esc(zl(r.amount)) : 'brak kwoty'}</strong></li>`;
    }).join('');
    const value = this.limitDraft ?? amountText(limit || lowest);
    const tooHigh = limit && lowest && lowest < limit
      ? `<p class="error">Limit jest wyższy niż najniższa kwota (${esc(zl(lowest))}).</p>` : '';
    return `<div class="santa-box santa-admin santa-excl">
      <span><strong>Ile kto może wydać</strong> (te kwoty widzi tylko admin).
      ${this.app.state.admin ? '' : 'Podgląd działa tylko w trybie admina, a ten wymaga ADMIN_PASSWORD na serwerze.'}</span>
      ${list ? `<ul>${list}</ul>` : ''}${tooHigh}
      <div class="santa-pair"><label for="santa-limit">Limit (zł)</label>
        <input id="santa-limit" inputmode="decimal" maxlength="12" autocomplete="off" value="${esc(value)}">
        <button type="button" class="btn-line" data-santa-limit>${limit ? 'Zmień limit' : 'Ustal limit'}</button></div></div>`;
  }

  /** „Kto z kim nie może”: pary, które nie losują siebie nawzajem (np. mieszkają razem). */
  exclusionsBox(drawn) {
    const m = this.model;
    const pairs = this.santa.exclusions || [];
    const rows = pairs.map(([a, b]) => `<li>${avatar(m.nameOf(a))}${avatar(m.nameOf(b))}
      <span>${esc(m.nameOf(a))} i ${esc(m.nameOf(b))}</span>
      ${drawn ? '' : `<button type="button" class="mini" data-santa-include="${esc(a)}" data-other="${esc(b)}">Usuń</button>`}</li>`).join('');
    const options = selected => this.santa.people.map((p, i) => `<option value="${esc(p.key)}" ${i === selected ? 'selected' : ''}>${esc(m.nameOf(p.key))}</option>`).join('');
    const form = drawn || this.santa.people.length < 2 ? '' : `<div class="santa-pair">
      <select id="santa-ex-a" aria-label="Pierwsza osoba">${options(0)}</select>
      <span>i</span>
      <select id="santa-ex-b" aria-label="Druga osoba">${options(1)}</select>
      <button type="button" class="btn-line" data-santa-exclude>Dodaj</button></div>`;
    if (!rows && drawn) return '';
    return `<div class="santa-box santa-admin santa-excl">
      <span><strong>Kto z kim nie może się wylosować</strong> (np. osoby, które mieszkają razem). Działa w obie strony.
      ${drawn ? 'Zmiany są możliwe po cofnięciu losowania.' : ''}</span>
      ${rows ? `<ul>${rows}</ul>` : ''}${form}</div>`;
  }

  personRow(p, drawn) {
    const name = this.model.nameOf(p.key);
    const { admin, adminEnabled } = this.app.state;
    const removable = !drawn && (admin || !adminEnabled);
    return `<div class="santa-person">${avatar(name)}<span>${esc(name)}${p.key === this.model.me ? ' (ty)' : ''}</span>
      ${removable ? `<button type="button" class="mini" data-santa-remove="${esc(p.key)}">Usuń</button>` : ''}</div>`;
  }

  /** Pobiera własne dane i los, gdy zmieni się osoba, zapis, losowanie albo klucz. */
  async syncMine(joined, drawn, code) {
    const inLast = this.inLast;
    const signature = [this.model.me, joined, this.santa.drawnAt, code, inLast && this.santa.last.drawnAt].join('|');
    if (signature === this.mineFor) return;
    this.mineFor = signature;
    this.revealed = null;
    this.lastReceiver = '';
    if (!joined && !inLast) {
      this.mine = { joined: false };
      return;
    }
    this.mine = null;
    try {
      const key = await this.myKey();
      const mine = await this.app.api.santaMine(this.app.identity.name, key ? await key.token() : '');
      const lastReceiver = mine.lastBox ? await this.openLast(key, mine.lastBox) : '';
      if (signature !== this.mineFor) return;
      this.mine = mine;
      this.lastReceiver = lastReceiver;
      this.render();
    } catch (e) {
      if (signature === this.mineFor) this.mineFor = ''; // spróbujemy przy następnym rysowaniu
    }
  }

  /** Czy trzeba ustalić, kogo ta osoba miała poprzednio (serwer nie ma par z tamtego losowania). */
  get inLast() {
    return Boolean(this.santa.last && !this.santa.last.known && this.santa.last.people.includes(this.model.me));
  }

  /** Klucz osoby z odszyfrowanego losu (imię mogło się zmienić; starsze losy mają samo imię). */
  receiverKey(payload) {
    const key = payload.key || keyOf(payload.name);
    return this.app.state.aliases[key] || key;
  }

  /** Kogo ta osoba miała w poprzedniej edycji; '' gdy nie da się ustalić. */
  async openLast(key, box) {
    try {
      const receiver = this.receiverKey(await key.open(box));
      return this.santa.last.people.includes(receiver) ? receiver : '';
    } catch {
      return '';
    }
  }

  /** Pobiera kwoty dla admina po każdej zmianie stanu. */
  async syncAmounts() {
    const { admin, v } = this.app.state;
    if (!admin || this.santa.drawnAt) {
      this.amounts = null;
      this.amountsFor = '';
      return;
    }
    if (this.amountsFor === v) return;
    this.amountsFor = v;
    try {
      const { rows } = await this.app.api.santaAmounts();
      if (this.amountsFor !== v) return;
      this.amounts = rows;
      this.render();
    } catch {
      if (this.amountsFor === v) this.amountsFor = ''; // spróbujemy przy następnym rysowaniu
    }
  }

  /** Pytanie o poprzedni los – tylko gdy nie da się go odczytać kluczem. */
  renderLast() {
    const box = $('#santa-last');
    box.hidden = !this.inLast || !this.mine;
    if (box.hidden) return;
    $('#santa-last-auto').hidden = !this.lastReceiver;
    $('#santa-last-pick').hidden = Boolean(this.lastReceiver);
    const m = this.model;
    const select = $('#santa-avoid');
    const html = '<option value="">Wybierz…</option>' + this.santa.last.people.filter(k => k !== m.me)
      .map(k => `<option value="${esc(k)}">${esc(m.nameOf(k))}</option>`).join('') + '<option value="?">Nie pamiętam albo nie ma na liście</option>';
    const signature = this.mineFor + html;
    if (select.dataset.for === signature) return;
    select.dataset.for = signature;
    select.innerHTML = html;
    select.value = this.mine.joined ? this.mine.avoid || '?' : '';
  }

  /** Wypełnia formularz zapisanymi danymi (raz na osobę, żeby nie nadpisywać tego, co ktoś wpisuje). */
  fillForm() {
    const me = this.model.me;
    const contact = this.mine?.contact;
    if (this.formOwner !== me) {
      this.formOwner = me;
      this.filledFor = '';
      this.setContact({});
      this.form.elements.amount.value = '';
    }
    if (!contact || this.filledFor === me) return;
    this.filledFor = me;
    this.setContact(contact);
    this.form.elements.amount.value = amountText(this.mine.amount);
  }

  setContact(contact) {
    for (const name of CONTACT_FIELDS) this.form.elements[name].value = contact[name] || '';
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
    if (this.inLast && !this.mine) return this.app.toast.show('Wczytuję twoje dane, spróbuj za chwilę.');
    const avoid = this.inLast ? this.lastReceiver || $('#santa-avoid').value : '';
    if (this.inLast && !avoid) return this.app.toast.show('Zaznacz, komu robisz prezent w poprzednich Mikołajkach.');
    const contact = Object.fromEntries(CONTACT_FIELDS.map(n => [n, f[n].value]));
    const joined = this.santa.people.some(p => p.key === this.model.me);
    let key;
    try {
      key = (await this.myKey()) || (await SantaKey.generate());
    } catch {
      return this.app.toast.show('Nie udało się utworzyć klucza w tej przeglądarce.');
    }
    const saved = await this.app.send('santaJoin', { pub: key.publicKey, token: await key.token(), contact, amount: f.amount.value, avoid });
    if (!saved) return;
    this.storeCode(key.code);
    this.filledFor = this.model.me;
    this.mineFor = '';
    if (!joined) this.keyOpen = true;
    this.render();
    this.app.toast.show(joined ? 'Zapisano zmiany.' : 'Jesteś na liście. Zachowaj link z kluczem.');
  }

  async leave() {
    if (!confirm('Wypisać się z Mikołajek?')) return;
    const key = await this.myKey();
    if (key) this.app.send('santaLeave', { token: await key.token() });
  }

  async useCode(input) {
    const m = String(input).trim().match(LINK);
    const code = m ? m[2] : String(input).trim();
    let key;
    try {
      key = await SantaKey.fromCode(code);
    } catch {
      return this.app.toast.show('To nie wygląda na klucz. Wklej cały link.');
    }
    const check = await this.app.api.santaMine(this.app.identity.name, await key.token()).catch(() => null);
    if (check && check.keyOk === false) return this.app.toast.show(`To nie jest klucz osoby ${this.app.identity.name}.`);
    this.storeCode(key.code);
    $('#santa-code').value = '';
    this.render();
    this.app.toast.show('Klucz zapisany na tym urządzeniu.');
  }

  /** Odszyfrowuje własny los; null, gdy się nie da (z komunikatem). */
  async openMine() {
    if (!this.mine?.box) {
      this.mineFor = '';
      this.render();
      this.app.toast.show('Wczytuję los, spróbuj za chwilę.');
      return null;
    }
    try {
      return await (await this.myKey()).open(this.mine.box);
    } catch {
      this.app.toast.show('Ten klucz nie otwiera losu. Poproś o cofnięcie losowania i zapisz się jeszcze raz.');
      return null;
    }
  }

  async reveal() {
    const mine = await this.openMine();
    if (!mine) return;
    this.revealed = mine;
    this.render();
  }

  /** Czy ta osoba kręciła już ruletką po tym losowaniu (na tym urządzeniu). */
  get wasSpun() {
    return this.app.prefs.get('mikolaj-ruletka-' + this.model.me) === String(this.santa.drawnAt);
  }

  /** Ruletka z imionami pozostałych osób; kulka staje na wyniku odszyfrowanym w przeglądarce. */
  async spin() {
    if (this.spinning) return;
    this.spinning = true;
    try {
      const mine = await this.openMine();
      if (!mine) return;
      const m = this.model;
      const { drawnAt } = this.santa;
      const receiver = this.receiverKey(mine);
      const listed = this.santa.people.some(p => p.key === receiver);
      const winner = listed ? m.nameOf(receiver) : mine.name;
      const names = this.santa.people.filter(p => p.key !== m.me).map(p => m.nameOf(p.key));
      if (!names.includes(winner)) names.push(winner);
      const finished = await new Roulette({
        names,
        winner,
        sound: this.app.prefs.get('mikolaj-dzwiek') === 'tak',
        onSound: on => this.app.prefs.set('mikolaj-dzwiek', on ? 'tak' : 'nie'),
      }).play();
      // W trakcie kręcenia ktoś mógł cofnąć losowanie albo zmienić osobę.
      if (!finished || this.santa.drawnAt !== drawnAt || this.model.me !== m.me) return;
      this.app.prefs.set('mikolaj-ruletka-' + m.me, String(drawnAt));
      this.revealed = mine;
      this.render();
    } finally {
      this.spinning = false;
    }
  }

  draw() {
    const n = this.santa.people.length;
    const ignoreLast = $('#santa-avoid-last')?.checked === false;
    const missing = (this.amounts || []).filter(r => !r.amount).length;
    const lowest = this.amounts?.find(r => r.amount)?.amount;
    const warnings = [
      missing && `Bez podanej kwoty: ${osoby(missing)}.`,
      lowest && lowest < this.santa.limit && 'Limit jest wyższy niż najniższa podana kwota.',
      ignoreLast && 'Ktoś może dostać tę samą osobę co poprzednio.',
    ].filter(Boolean).map(w => w + ' ').join('');
    if (confirm(`${warnings}Losować teraz dla ${osoby(n)}? Potem nie da się już zmieniać danych ani listy, chyba że cofniesz losowanie.`)) {
      this.app.send('santaDraw', { ignoreLast });
    }
  }

  undraw() {
    if (confirm('Cofnąć losowanie? Wszystkie losy przepadną, a po ponownym losowaniu każdy dostanie nowy. Na kolejny rok użyj „Zacznij nową edycję”.')) this.app.send('santaUndraw');
  }

  async setLimit() {
    if (await this.app.send('santaLimit', { limit: $('#santa-limit').value })) {
      this.limitDraft = null;
      this.render();
    }
  }

  newEdition() {
    if (confirm('Zacząć nową edycję? Lista, kwoty i dane do paczek zostaną wyczyszczone, a obecnych losów nie da się już otworzyć na stronie. Zrób to dopiero, gdy wszystkie prezenty dotrą.')) {
      this.limitDraft = null;
      this.app.send('santaNewEdition');
    }
  }

  exclude(a, b) {
    if (a === b) return this.app.toast.show('Wybierz dwie różne osoby.');
    this.app.send('santaExclude', { a, b });
  }

  remove(key) {
    if (confirm(`Usunąć z Mikołajek: ${this.model.nameOf(key)}?`)) this.app.send('santaRemove', { key });
  }

  async copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      this.app.toast.show(`${label}: skopiowano.`);
    } catch {
      prompt('Skopiuj:', value);
    }
  }
}
