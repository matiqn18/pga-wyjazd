'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const UserError = require('../util/UserError');
const { clean, newId } = require('../util/text');

const MAX_CHUNK = 32 * 1024 * 1024;
const FREE_RESERVE = 1024 ** 3; // tyle miejsca na dysku zostaje zawsze wolne
const STALE_UPLOAD_MS = 24 * 3600e3;
const TRASH_MS = 30 * 24 * 3600e3; // tyle usunięty plik czeka w koszu

/** CRC32 z zlib (Node 22+), a w starszym Node – tablicowo. */
const crc32 = zlib.crc32 || (() => {
  const table = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  return (buf, crc = 0) => {
    crc = ~crc;
    for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return ~crc >>> 0;
  };
})();

/** Nazwa pliku od użytkownika: bez ścieżki i znaków zakazanych w Windows. */
function safeFileName(raw) {
  const base = String(raw ?? '').split(/[\\/]/).pop();
  return clean(base.replace(/[<>:"|?*]/g, '_'), 120).replace(/^\.+/, '') || 'plik';
}

/**
 * Zdjęcia i filmy z wyjazdu: pliki w `dir`, spis w osobnym pliku JSON
 * (nie w stanie wyjazdu, żeby nie spowalniać odpytywania).
 *
 * Wysyłanie w kawałkach: start() → append() aż do końca → plik trafia do spisu.
 * Przerwany kawałek nie psuje niczego: klient pyta o offset i wysyła dalej.
 *
 * Wpis w spisie: { id, name, size, crc, sha, by, byKey, at }
 * Usunięty plik trafia do `trash` (wpis + deletedAt, deletedBy) i znika z dysku po TRASH_MS.
 */
class MediaStore {
  static TRASH_MS = TRASH_MS;

  constructor(dir, store) {
    this.dir = dir;
    this.store = store;
    this.uploads = new Map(); // id → wysyłanie w toku (tylko w pamięci)
    this.finished = new Map(); // id → { result, at }: wynik dla klienta, do którego nie dotarła odpowiedź
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    const { items = [], trash = [] } = this.store.read() || {};
    this.items = items;
    this.trash = trash;
    this.purgeTrash();
    // Niedokończone wysyłki sprzed restartu i tak by się nie dokończyły.
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith('.part')) fs.unlinkSync(path.join(this.dir, f));
    return this;
  }

  fileOf(id) {
    return path.join(this.dir, id);
  }

  save() {
    this.store.write({ items: this.items, trash: this.trash });
  }

  get totalSize() {
    return this.items.reduce((sum, x) => sum + x.size, 0);
  }

  find(id) {
    return this.items.find(x => x.id === id);
  }

  /**
   * Zaczyna wysyłanie. Ten sam plik (nazwa i rozmiar) już jest →
   * `{ duplicate: true }` bez wysyłania.
   */
  start(actor, { file, size }) {
    const name = safeFileName(file);
    size = Number(size);
    if (!Number.isSafeInteger(size) || size <= 0) UserError.fail('Pusty plik.');
    if (this.items.some(x => x.name === name && x.size === size)) return { duplicate: true };
    this.sweepStale();
    if (size + this.reservedBytes() + FREE_RESERVE > this.freeBytes()) UserError.fail('Brak miejsca na serwerze.');

    const id = newId(crypto);
    const upload = { id, name, size, received: 0, by: actor.name, byKey: actor.key, busy: false, touched: Date.now() };
    fs.writeFileSync(this.partOf(upload), '');
    this.uploads.set(id, upload);
    return { id, offset: 0 };
  }

  /** Dopisuje kawałek z `stream` od `offset`. Zwraca { offset } albo gotowy wpis po ostatnim kawałku. */
  async append(id, offset, stream) {
    const finished = this.finished.get(id);
    if (finished) return finished.result;
    const upload = this.uploads.get(id);
    if (!upload) throw Object.assign(new UserError('Wysyłanie wygasło, zacznij od nowa.'), { status: 404 });
    if (upload.busy || offset !== upload.received) {
      throw Object.assign(new UserError('Zły offset.'), { status: 409, offset: upload.received });
    }
    upload.busy = true;
    upload.touched = Date.now();
    const handle = await fsp.open(this.partOf(upload), 'a');
    try {
      let chunkBytes = 0;
      for await (const chunk of stream) {
        chunkBytes += chunk.length;
        if (chunkBytes > MAX_CHUNK || upload.received + chunk.length > upload.size) UserError.fail('Za dużo danych.');
        await handle.write(chunk);
        upload.received += chunk.length;
      }
    } finally {
      await handle.close();
      upload.busy = false;
    }
    if (upload.received < upload.size) return { offset: upload.received };
    // Powtórzony ostatni kawałek dostaje ten sam wynik, także gdy skrót jeszcze się liczy.
    const result = this.finish(upload);
    this.finished.set(id, { result, at: Date.now() });
    result.catch(() => this.finished.delete(id));
    return result;
  }

  /** Ostatni kawałek doszedł: CRC (do ZIP-a), skrót (wykrywa duplikaty), wpis do spisu. */
  async finish(upload) {
    this.uploads.delete(upload.id);
    const part = this.partOf(upload);
    let crc = 0;
    const hash = crypto.createHash('sha256');
    for await (const buf of fs.createReadStream(part, { highWaterMark: 1 << 20 })) {
      crc = crc32(buf, crc);
      hash.update(buf);
    }
    const sha = hash.digest('hex');
    if (this.items.some(x => x.sha === sha)) {
      await fsp.unlink(part);
      return { duplicate: true };
    }
    await fsp.rename(part, this.fileOf(upload.id));
    const { id, name, size, by, byKey } = upload;
    const item = { id, name, size, crc, sha, by, byKey, at: Date.now() };
    this.items.push(item);
    this.save();
    return { done: true, item };
  }

  /** Przenosi plik do kosza; `by` = imię usuwającej osoby. */
  remove(id, by) {
    const item = this.find(id) || UserError.fail('Nie ma takiego pliku.');
    this.items = this.items.filter(x => x !== item);
    this.trash.push({ ...item, deletedAt: Date.now(), deletedBy: by });
    this.save();
    return item;
  }

  restore(id) {
    const found = this.trash.find(x => x.id === id) || UserError.fail('Tego pliku nie ma już w koszu.');
    if (this.items.some(x => x.sha === found.sha)) UserError.fail('Ten plik jest już na liście (ktoś wrzucił go jeszcze raz).');
    const { deletedAt, deletedBy, ...item } = found;
    this.trash = this.trash.filter(x => x !== found);
    this.items = [...this.items, item].sort((a, b) => a.at - b.at);
    this.save();
    return item;
  }

  /** Kasuje na stałe pliki, które leżą w koszu dłużej niż TRASH_MS. */
  purgeTrash() {
    const expired = this.trash.filter(x => Date.now() - x.deletedAt >= TRASH_MS);
    if (!expired.length) return;
    this.trash = this.trash.filter(x => !expired.includes(x));
    this.save();
    for (const x of expired) fs.rmSync(this.fileOf(x.id), { force: true });
  }

  partOf(upload) {
    return path.join(this.dir, upload.id + '.part');
  }

  /** Miejsce zajęte przez rozpoczęte wysyłki, których jeszcze nie ma na dysku. */
  reservedBytes() {
    return [...this.uploads.values()].reduce((sum, u) => sum + u.size - u.received, 0);
  }

  freeBytes() {
    if (!fs.statfsSync) return Infinity;
    const s = fs.statfsSync(this.dir);
    return s.bavail * s.bsize;
  }

  sweepStale() {
    const now = Date.now();
    for (const [id, f] of this.finished) if (now - f.at > STALE_UPLOAD_MS) this.finished.delete(id);
    for (const upload of this.uploads.values()) {
      if (!upload.busy && now - upload.touched > STALE_UPLOAD_MS) {
        this.uploads.delete(upload.id);
        fs.rmSync(this.partOf(upload), { force: true });
      }
    }
  }
}

module.exports = MediaStore;
