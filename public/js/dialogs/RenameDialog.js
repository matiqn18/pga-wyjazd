import { $ } from '../core/dom.js';
import { Dialog } from './Dialog.js';

/** Zmiana imienia przez admina: stare imię zostaje przy osobie albo jest zwalniane dla kogoś innego. */
export class RenameDialog extends Dialog {
  constructor(app) {
    super(app, 'rename');
    this.key = null;
  }

  openFor(key, name) {
    this.key = key;
    this.form.reset();
    this.form.newName.value = name;
    $('#rename-old').textContent = name;
    this.open();
    this.form.newName.select();
  }

  async submit() {
    const f = this.form;
    const saved = await this.app.send('personRename', { key: this.key, newName: f.newName.value, release: f.old.value === 'release' });
    if (saved) {
      this.close();
      this.app.toast.show('Zapisane.');
    }
  }
}
