import { refresh, session, state } from './api.js';
import { button, h } from './ui.js';
import { boardView } from './views/board.js';
import { dailyView } from './views/daily.js';
import { homeView } from './views/home.js';
import { liveView } from './views/live.js';
import { practiceView } from './views/practice.js';
import { profileView } from './views/profile.js';
import { wordsView } from './views/words.js';

const view = document.getElementById('view');
const nav = document.getElementById('nav');
const top = document.getElementById('top');

const ROUTES = {
  home: homeView,
  daily: dailyView,
  practice: practiceView,
  live: liveView,
  words: wordsView,
  board: boardView,
  profile: profileView,
};
const TABS = [
  ['home', '🏠', 'Home'],
  ['daily', '📅', 'Daily'],
  ['practice', '🎯', 'Practice'],
  ['live', '⚡', 'Live'],
  ['words', '🗂️', 'Words'],
  ['board', '🏆', 'Ranking'],
];

let cleanup = null;
let visit = 0;

/** Screens are functions that fill `root`; they may return a function to call when leaving. */
async function render() {
  const thisVisit = ++visit;
  cleanup?.();
  cleanup = null;
  window.speechSynthesis?.cancel();

  const [name = 'home', ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  try {
    if (session.token) await refresh();
  } catch (error) {
    if (error.status !== 401) return showError(error);
    session.token = null; // the saved player is gone, for example after the data was reset
    state.me = null;
  }
  if (thisVisit !== visit) return;

  const route = state.me ? (Object.hasOwn(ROUTES, name) ? name : 'home') : 'profile';
  drawChrome(route);
  const root = h('div', { class: 'screen' });
  view.replaceChildren(root);
  window.scrollTo(0, 0);
  try {
    const result = await ROUTES[route](root, params, render);
    if (thisVisit === visit) cleanup = result ?? null;
    else result?.();
  } catch (error) {
    if (thisVisit === visit) showError(error);
  }
}

function showError(error) {
  view.replaceChildren(
    h('div', { class: 'screen' }, h('div', { class: 'card empty' }, h('p', {}, error.message), button('Try again', render))),
  );
}

function drawChrome(route) {
  const signedIn = Boolean(state.me);
  nav.hidden = top.hidden = !signedIn;
  if (!signedIn) return;
  nav.replaceChildren(
    ...TABS.map(([id, icon, label]) =>
      h('a', { href: `#/${id}`, 'aria-current': id === route ? 'page' : null }, h('span', { 'aria-hidden': 'true' }, icon), label),
    ),
  );
  top.replaceChildren(
    h('a', { class: 'brand', href: '#/home' }, h('img', { src: '/icon.svg', alt: '', width: 28, height: 28 }), 'Wordmates'),
    h('a', { class: 'who', href: '#/profile', 'aria-label': `Your profile, ${state.me.name}` }, state.me.avatar, h('span', {}, state.me.name)),
  );
}

// Keys 1 to 4 pick an answer, and Enter moves on, unless the player is typing.
window.addEventListener('keydown', (event) => {
  if (event.target.matches('input, textarea, select') || event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^[1-4]$/.test(event.key)) view.querySelectorAll('.option:not(:disabled)')[event.key - 1]?.click();
  if (event.key === 'Enter' && !event.target.closest('button, a')) view.querySelector('.next')?.click();
});
window.addEventListener('hashchange', render);
render();

