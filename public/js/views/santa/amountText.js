/** Grosze → tekst do pola formularza: „45,50” albo „50”. */
export const amountText = grosze => (grosze ? (grosze / 100).toFixed(grosze % 100 ? 2 : 0).replace('.', ',') : '');
