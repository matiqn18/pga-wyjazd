import { shuffled } from '../core/shuffled.js';

/**
 * Zakryte bilety, pod każdym inna gra. Co się odkryje, w to się gra.
 * pickGame() → Promise<klucz z GAMES albo null>; null = okno zamknięte bez wyboru.
 */
const SHOW_MS = 1500; // ile widać odkryte bilety, zanim zacznie się gra

const GAMES = {
  ruletka: {
    name: 'Ruletka',
    result: 'Wypadła ruletka',
    icon: '<circle cx="32" cy="32" r="28" fill="#0e3a47"/><circle cx="32" cy="32" r="18" fill="none" stroke="#d11a76" stroke-width="12" stroke-dasharray="9.425 9.425"/><circle cx="32" cy="32" r="11" fill="#fff"/><path d="M32 32V24M32 32l6 4" stroke="#0e3a47" stroke-width="3"/><circle cx="32" cy="9" r="4" fill="#ffe14d"/>',
  },
  bandyta: {
    name: 'Jednoręki bandyta',
    result: 'Wypadł jednoręki bandyta',
    icon: '<path d="M3 8h46v48H3z" fill="#0e3a47"/><path d="M8 13h36v38H8z" fill="#fff"/><path d="M8 25h36v14H8z" fill="#d5eeef"/><path d="M14 13v38M26 13v38M38 13v38" stroke="#85ced1" stroke-width="3"/><g fill="#d11a76" stroke="#0e3a47" stroke-width="2"><circle cx="14" cy="32" r="4.5"/><circle cx="26" cy="32" r="4.5"/><circle cx="38" cy="32" r="4.5"/></g><path d="M49 40h7V18" fill="none" stroke="#0e3a47" stroke-width="4"/><circle cx="56" cy="15" r="5" fill="#d11a76" stroke="#0e3a47" stroke-width="2.5"/>',
  },
  plinko: {
    name: 'Plinko',
    result: 'Wypadło plinko',
    icon: '<path d="M6 5h52v54H6z" fill="#dce4e7"/><g fill="#0e3a47"><circle cx="32" cy="23" r="3"/><circle cx="22" cy="32" r="3"/><circle cx="42" cy="32" r="3"/><circle cx="13" cy="41" r="3"/><circle cx="32" cy="41" r="3"/><circle cx="51" cy="41" r="3"/><path d="M6 47h16v12H6zM42 47h16v12H42z"/></g><path d="M23 47h18v12H23z" fill="#d11a76"/><circle cx="26" cy="13" r="5.5" fill="#d11a76"/>',
  },
};

export function pickGame() {
  const order = shuffled(Object.keys(GAMES));
  const element = document.createElement('dialog');
  element.className = 'picker';
  element.setAttribute('aria-labelledby', 'picker-title');
  element.innerHTML = `
    <button type="button" class="game-close" aria-label="Zamknij">×</button>
    <h2 id="picker-title" role="status">Odkryj bilet i zobacz, w co grasz</h2>
    <div class="picker-cards">${order.map((id, i) => `
      <button type="button" class="picker-card" data-game="${id}" aria-label="Zakryty bilet ${i + 1}">
        <span class="picker-back"></span>
        <span class="picker-front"><svg viewBox="0 0 64 64" aria-hidden="true">${GAMES[id].icon}</svg><b>${GAMES[id].name}</b></span>
      </button>`).join('')}</div>`;
  document.body.append(element);
  element.showModal();
  let chosen = null, finished = false;
  element.querySelector('.game-close').addEventListener('click', () => element.close());
  element.addEventListener('click', e => {
    const card = e.target.closest('.picker-card');
    if (!card || chosen) return;
    chosen = card.dataset.game;
    card.classList.add('is-chosen');
    element.classList.add('is-open');
    element.querySelector('h2').textContent = GAMES[chosen].result;
    setTimeout(() => { finished = true; element.close(); }, SHOW_MS);
  });
  return new Promise(resolve => {
    element.addEventListener('close', () => {
      element.remove();
      resolve(finished ? chosen : null);
    });
  });
}
