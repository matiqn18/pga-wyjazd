import { $, esc, keyOf } from '../core/dom.js';
import { osoby, shortTime, zl } from '../core/format.js';
import { SantaKey } from '../core/SantaKey.js';
import { avatar } from '../ui/components.js';
import { SantaKeys } from './santa/SantaKeys.js';
import { SantaOrganizer } from './santa/SantaOrganizer.js';
import { SantaResult } from './santa/SantaResult.js';
import { SantaSignup } from './santa/SantaSignup.js';
import { View } from './View.js';

/**
 * Zakładka „Mikołajki”. Składa ekran z części w santa/: klucz na urządzeniu (SantaKeys), zapis
 * (SantaSignup), panel organizatora (SantaOrganizer) i własny los (SantaResult), a sama trzyma
 * dane wspólne: własny zapis z serwera i los z poprzedniej edycji.
 * Los otwiera tylko klucz z tej przeglądarki (szczegóły w core/SantaKey.js i src/domain/Santa.js).
 *
 * Formularze są w HTML na stałe (przerysowanie nie kasuje wpisanego tekstu);
 * render() tylko je pokazuje, chowa i wypełnia.
 */
export class SantaView extends View {
  constructor(app) {
    super(app, 'mikolaj');
    this.summary = $('#santa-summary');
    this.status = $('#santa-status');
    this.restore = $('#santa-restore');
    this.people = $('#santa-people');
    this.count = $('#santa-count');

    this.mine = null;        // odpowiedź /api/santa/mine dla `mineFor`
    this.mineFor = '';
    this.lastReceiver = '';  // kogo ta osoba miała w poprzedniej edycji (odczytane kluczem z tego urządzenia)

    this.keys = new SantaKeys(this);
    this.signup = new SantaSignup(this);
    this.organizer = new SantaOrganizer(this);
    this.result = new SantaResult(this);
    this.on('click', '[data-copy]', el => this.copy(el.dataset.copy, el.dataset.copyLabel));
  }

  get santa() {
    return this.app.state.santa;
  }

  // ---------- rysowanie ----------

  render() {
    if (!SantaKey.supported) {
      this.summary.textContent = 'Mikołajki działają tylko na stronie z https (szyfrowanie w przeglądarce).';
      this.signup.form.hidden = this.restore.hidden = true;
      return;
    }
    this.keys.checkLink();
    const m = this.model;
    const s = this.santa;
    const drawn = Boolean(s.drawnAt);
    const joined = s.people.some(p => p.key === m.me);
    const code = this.keys.storedCode();
    this.syncMine(joined, drawn, code);
    this.organizer.syncAmounts();
    const keyWrong = this.mine?.joined && this.mine.keyOk === false;
    const hasKey = Boolean(code) && !keyWrong;

    this.summary.textContent = (drawn
      ? `Losowanie: ${shortTime(s.drawnAt)}, ${osoby(s.people.length)}. Każda osoba widzi tylko swój los.`
      : 'Zapisz się z danymi do paczki. Po losowaniu każda osoba zobaczy, komu robi prezent i gdzie go wysłać. Strona pokaże wynik tylko tobie, admin też go tu nie zobaczy. Serwer zapamięta, kto komu robi prezent, tylko po to, żeby w kolejnej edycji nikt nie miał tej samej osoby.')
      + (s.limit
        ? ` Limit na prezent: ${zl(s.limit)} (bez kosztów wysyłki i bez dodatków zrobionych ręcznie).`
        : ' Limit na prezent ustali admin, gdy wszyscy podadzą swoje kwoty.');

    this.signup.form.hidden = drawn || (joined && !hasKey);
    this.restore.hidden = !joined || hasKey;
    $('#santa-form-title').textContent = joined ? 'Twoje dane do paczki' : 'Zapisz się';
    $('#santa-submit').textContent = joined ? 'Zapisz zmiany' : 'Zapisz się do losowania';
    this.signup.fillForm();
    this.signup.renderLast();

    this.setHtml(this.status, [
      this.myStatus(joined, drawn, hasKey),
      joined && hasKey ? this.keys.keyBox() : '',
      this.organizer.organizerBox(drawn),
    ].join(''));
    this.count.textContent = s.people.length ? `(${s.people.length})` : '';
    this.setHtml(this.people, s.people.map(p => this.personRow(p, drawn)).join('') || '<p class="muted">Nikt się jeszcze nie zapisał.</p>');
    this.signup.renderChosen();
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
    return this.result.box();
  }

  personRow(p, drawn) {
    const name = this.model.nameOf(p.key);
    const { admin, adminEnabled } = this.app.state;
    const removable = !drawn && (admin || !adminEnabled);
    return `<div class="santa-person">${avatar(name)}<span>${esc(name)}${p.key === this.model.me ? ' (ty)' : ''}</span>
      ${removable ? `<button type="button" class="mini" data-santa-remove="${esc(p.key)}">Usuń</button>` : ''}</div>`;
  }

  // ---------- własne dane z serwera ----------

  /** Pobiera własne dane i los, gdy zmieni się osoba, zapis, losowanie albo klucz. */
  async syncMine(joined, drawn, code) {
    const inLast = this.inLast;
    const signature = [this.model.me, joined, this.santa.drawnAt, code, inLast && this.santa.last.drawnAt].join('|');
    if (signature === this.mineFor) return;
    this.mineFor = signature;
    this.result.revealed = null;
    this.lastReceiver = '';
    if (!joined && !inLast) {
      this.mine = { joined: false };
      return;
    }
    this.mine = null;
    try {
      const key = await this.keys.myKey();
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
  receiverKey(payload, drawnAt) {
    return this.model.keyAt(payload.key || keyOf(payload.name), drawnAt);
  }

  /** Kogo ta osoba miała w poprzedniej edycji; '' gdy nie da się ustalić. */
  async openLast(key, box) {
    try {
      const receiver = this.receiverKey(await key.open(box), this.santa.last.drawnAt);
      return this.santa.last.people.includes(receiver) ? receiver : '';
    } catch {
      return '';
    }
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
