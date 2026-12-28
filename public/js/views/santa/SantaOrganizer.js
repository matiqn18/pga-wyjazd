import { $, esc } from '../../core/dom.js';
import { osoby, zl } from '../../core/format.js';
import { avatar } from '../../ui/components.js';
import { SantaPart } from './SantaPart.js';
import { amountText } from './amountText.js';

/** Panel organizatora (admina): kwoty i limit, wykluczenia, losowanie, nowa edycja. */
export class SantaOrganizer extends SantaPart {
  constructor(view) {
    super(view);
    this.amounts = null;     // kwoty dla admina, dla wersji stanu `amountsFor`
    this.amountsFor = '';
    this.limitDraft = null;  // limit wpisywany przez admina (przerysowanie go nie kasuje)

    view.on('click', '[data-santa-draw]', () => this.draw());
    view.on('click', '[data-santa-undraw]', () => this.undraw());
    view.on('click', '[data-santa-remove]', el => this.remove(el.dataset.santaRemove));
    view.on('click', '[data-santa-exclude]', () => this.exclude($('#santa-ex-a').value, $('#santa-ex-b').value));
    view.on('click', '[data-santa-include]', el => this.app.send('santaInclude', { a: el.dataset.santaInclude, b: el.dataset.other }));
    view.on('click', '[data-santa-limit]', () => this.setLimit());
    view.on('click', '[data-santa-new]', () => this.newEdition());
    view.on('input', '#santa-limit', el => { this.limitDraft = el.value; });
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
      this.view.render();
    } catch {
      if (this.amountsFor === v) this.amountsFor = ''; // spróbujemy przy następnym rysowaniu
    }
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

  // ---------- akcje ----------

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
      this.view.render();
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
}
