'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Cały stan w jednym pliku JSON: zapis atomowy (plik tymczasowy + rename) i kopie zapasowe:
 *   – przy starcie (zostaje `keepBackups` ostatnich, bez powtórek tej samej treści),
 *   – raz dziennie, przed pierwszą zmianą danego dnia (zostaje `keepDaily` ostatnich).
 * Kopię dostaje tylko poprawny plik, więc uszkodzony nie wypiera dobrych kopii.
 */
class JsonFileStore {
  constructor(dir, { name = 'pga', keepBackups = 5, keepDaily = 14 } = {}) {
    this.dir = dir;
    this.name = name;
    this.keepBackups = keepBackups;
    this.keepDaily = keepDaily;
    this.lastDaily = ''; // dzień, dla którego kopia dzienna już jest
    this.file = path.join(dir, `${name}.json`);
    this.backupDir = path.join(dir, 'backup');
  }

  /** Zwraca zapisane dane albo `null`, gdy pliku jeszcze nie ma. Przy okazji robi kopię. */
  read() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.file)) return null;
    const raw = fs.readFileSync(this.file, 'utf8');
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new Error(`plik ${this.file} jest uszkodzony (${e.message}). Przywróć kopię z ${this.backupDir}`);
    }
    this.backup(raw);
    return data;
  }

  write(data) {
    this.backupDaily();
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(data));
      fs.fsyncSync(fd); // bez tego zanik prądu może zostawić pusty plik
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  /** Rzuca czytelny błąd, gdy katalog danych nie jest zapisywalny. */
  assertWritable() {
    fs.accessSync(this.dir, fs.constants.W_OK);
  }

  backup(raw) {
    try {
      fs.mkdirSync(this.backupDir, { recursive: true });
      const pattern = new RegExp(`^${this.name}-\\d.*\\.json$`);
      const newest = this.backups(pattern).pop();
      if (newest && fs.readFileSync(path.join(this.backupDir, newest), 'utf8') === raw) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.writeFileSync(path.join(this.backupDir, `${this.name}-${stamp}.json`), raw);
      this.prune(pattern, this.keepBackups);
    } catch (e) {
      console.error('Kopia zapasowa nieudana:', e.message);
    }
  }

  /** Stan sprzed pierwszej zmiany danego dnia. */
  backupDaily() {
    const day = new Date().toISOString().slice(0, 10);
    if (day === this.lastDaily) return;
    this.lastDaily = day;
    try {
      const target = path.join(this.backupDir, `${this.name}-dzien-${day}.json`);
      if (!fs.existsSync(this.file) || fs.existsSync(target)) return;
      fs.mkdirSync(this.backupDir, { recursive: true });
      fs.copyFileSync(this.file, target);
      this.prune(new RegExp(`^${this.name}-dzien-.*\\.json$`), this.keepDaily);
    } catch (e) {
      console.error('Kopia dzienna nieudana:', e.message);
    }
  }

  /** Nazwy kopii pasujące do wzorca, od najstarszej. */
  backups(pattern) {
    return fs.readdirSync(this.backupDir).filter(f => pattern.test(f)).sort();
  }

  prune(pattern, keep) {
    for (const f of this.backups(pattern).slice(0, -keep)) fs.unlinkSync(path.join(this.backupDir, f));
  }
}

module.exports = JsonFileStore;
