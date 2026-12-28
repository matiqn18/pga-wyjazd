'use strict';
const UserError = require('./UserError');

/** „12,50”, „12.5”, „12 zł” → 1250 groszy. */
function parseGrosze(value) {
  const s = String(value ?? '').replace(/\s|zł|pln/gi, '').replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) UserError.fail('Podaj kwotę, np. 120 albo 45,50.');
  const grosze = Math.round(Number(s) * 100);
  if (grosze <= 0) UserError.fail('Kwota musi być większa od zera.');
  return grosze;
}

module.exports = { parseGrosze };
