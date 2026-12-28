import { $, esc, keyOf } from '../../core/dom.js';
import { SantaKey } from '../../core/SantaKey.js';
import { SantaPart } from './SantaPart.js';

const LINK = /#?mikolaj=(.+)\.([A-Za-z0-9_-]{128})$/;

/** Klucz do losu na tym urządzeniu: zapamiętywanie, link zapasowy i wczytywanie z linku. */
export class SantaKeys extends SantaPart {
  constructor(view) {
    super(view);
    this.keyOpen = false;    // rozwinięty blok z linkiem do klucza
    this.unsavedCodes = {};  // klucze, których przeglądarka nie pozwala zapamiętać (działają do zamknięcia strony)

    this.importFromLink();
    // Link wklejony w kartę, w której strona już jest otwarta: zmienia się tylko #.
    window.addEventListener('hashchange', () => { if (this.importFromLink()) this.app.show('mikolaj'); });
    view.onSubmit(view.restore, () => this.useCode($('#santa-code').value));
    // „toggle” nie wypływa w górę, więc łapiemy go w fazie przechwytywania.
    view.root.addEventListener('toggle', e => { if (e.target.matches('.santa-key')) this.keyOpen = e.target.open; }, true);
  }

  storedCode(key = this.model.me) {
    if (!key) return '';
    const own = this.app.prefs.get('mikolaj-' + key) || this.unsavedCodes[key];
    if (own) return own;
    // Po zmianie imienia przez admina klucz leży pod starym kluczem osoby.
    const { aliases = {}, released = [] } = this.app.state || {};
    const former = [...Object.entries(aliases), ...released.map(r => [r.from, r.to])].filter(([, to]) => to === key);
    return former.map(([from]) => this.app.prefs.get('mikolaj-' + from)).find(Boolean) || '';
  }

  /** Zwraca false, gdy przeglądarka nie zapamiętała klucza (np. zablokowany localStorage). */
  storeCode(code, key = this.model.me) {
    this.app.prefs.set('mikolaj-' + key, code);
    const saved = this.app.prefs.get('mikolaj-' + key) === code;
    if (saved) delete this.unsavedCodes[key];
    else this.unsavedCodes[key] = code;
    return saved;
  }

  async myKey() {
    const code = this.storedCode();
    return code ? SantaKey.fromCode(code) : null;
  }

  linkFor(code) {
    return `${location.origin}/#mikolaj=${encodeURIComponent(this.app.identity.name)}.${code}`;
  }

  /**
   * Link z kluczem (#mikolaj=Imię.kod): odkłada klucz do sprawdzenia i otwiera tę zakładkę.
   * Fragment nie trafia na serwer. Zwraca true, gdy w adresie był klucz.
   */
  importFromLink() {
    const m = location.hash.match(LINK);
    if (!m) return false;
    history.replaceState(null, '', location.pathname + location.search);
    const name = decodeURIComponent(m[1]);
    if (!this.app.identity.known) this.app.identity.set(name);
    this.app.prefs.set('mikolaj-link', JSON.stringify({ name, code: m[2] }));
    this.app.prefs.set('widok', 'mikolaj');
    return true;
  }

  /**
   * Zapisuje klucz z linku. Klucz, który już jest na tym urządzeniu, podmienia tylko wtedy,
   * gdy serwer potwierdzi ten z linku: stary albo cudzy link nie może zabrać dostępu do losu.
   */
  async checkLink() {
    const saved = this.app.prefs.get('mikolaj-link');
    if (!saved || this.checkingLink) return;
    this.checkingLink = true;
    try {
      const { name, code } = JSON.parse(saved);
      const message = await this.acceptLink(name, code);
      if (this.app.prefs.get('mikolaj-link') === saved) this.app.prefs.set('mikolaj-link', '');
      this.app.toast.show(message);
    } catch {
      return; // brak połączenia: spróbujemy przy następnym rysowaniu
    } finally {
      this.checkingLink = false;
    }
    this.view.render();
  }

  /** Zwraca komunikat o wyniku; rzuca błąd tylko wtedy, gdy nie da się zapytać serwera. */
  async acceptLink(name, code) {
    const key = await SantaKey.fromCode(code).catch(() => null);
    if (!key) return 'Klucz w tym linku jest uszkodzony.';
    const ok = `Klucz Mikołajek (${name}) zapisany na tym urządzeniu.`;
    const owner = keyOf(name);
    // Imię z linku mogło zostać zwolnione: wtedy klucz należy do osoby pod nowym imieniem.
    const owners = [owner, ...this.app.state.released.filter(r => r.from === owner).map(r => r.to)];
    for (const candidate of owners) {
      const mine = await this.app.api.santaMine(this.model.nameOf(candidate), await key.token());
      if (!mine.keyOk && (mine.joined || !mine.lastBox)) continue;
      this.storeCode(code, candidate);
      return ok;
    }
    if (![code, ''].includes(this.storedCode(owner))) return 'Ten link ma stary albo cudzy klucz. Zostaje klucz, który jest na tym urządzeniu.';
    this.storeCode(code, owner);
    return ok;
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
    this.view.render();
    this.app.toast.show('Klucz zapisany na tym urządzeniu.');
  }

  keyBox() {
    const link = this.linkFor(this.storedCode());
    return `<details class="history santa-key" ${this.keyOpen ? 'open' : ''}>
      <summary>Klucz do twojego losu</summary>
      <p class="where-hint">Los otworzysz tylko tym kluczem. Jest zapisany w tej przeglądarce. Zachowaj link z kluczem (np. wyślij go sobie w prywatnej wiadomości): na innym telefonie albo po wyczyszczeniu przeglądarki otworzysz nim swój los. Nikomu go nie pokazuj.</p>
      <button type="button" class="btn-line" data-copy="${esc(link)}" data-copy-label="Link z kluczem">Skopiuj link z kluczem</button>
    </details>`;
  }
}
