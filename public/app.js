import { api, refresh, state } from './api.js';
import { button, h } from './ui.js';
import { adminView } from './views/admin.js';
import { boardView } from './views/board.js';
import { dailyView } from './views/daily.js';
import { homeView } from './views/home.js';
import { loginView, rememberPlace, returnToPlace } from './views/login.js';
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
  admin: adminView,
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
  let session;
  try {
    session = await api('GET', `/session?invite=${name === 'invite' ? encodeURIComponent(params[0] ?? '') : ''}`);
    state.me = session.me;
    if (state.me && !state.me.name && (await claimOldPlayer())) return render();
    if (state.me?.name) await refresh();
  } catch (error) {
    return showError(error);
  }
  if (thisVisit !== visit) return;

  if (state.me?.name && returnToPlace()) return;
  const route = !state.me ? 'login' : !state.me.name ? 'profile' : Object.hasOwn(ROUTES, name) ? name : 'home';
  drawChrome(route);
  const root = h('div', { class: 'screen' });
  view.replaceChildren(root);
  window.scrollTo(0, 0);
  if (route === 'login') {
    rememberPlace(name);
    return loginView(root, session, name, params);
  }
  try {
    const result = await ROUTES[route](root, params, render);
    if (thisVisit === visit) cleanup = result ?? null;
    else result?.();
  } catch (error) {
    if (thisVisit === visit) showError(error);
  }
}

/** Before there were logins, a player was only a secret in this browser. Bring that player along. */
async function claimOldPlayer() {
  const key = 'wordmates-token';
  const token = localStorage.getItem(key);
  if (!token) return false;
  const { claimed } = await api('POST', '/claim', { token });
  localStorage.removeItem(key);
  return claimed;
}

function showError(error) {
  view.replaceChildren(
    h('div', { class: 'screen' }, h('div', { class: 'card empty' }, h('p', {}, error.message), button('Try again', render))),
  );
}

function drawChrome(route) {
  const signedIn = Boolean(state.me?.name);
  nav.hidden = top.hidden = !signedIn;
  if (!signedIn) return;
  nav.replaceChildren(
    ...TABS.map(([id, icon, label]) =>
      h('a', { href: `#/${id}`, 'aria-current': id === route ? 'page' : null }, h('span', { 'aria-hidden': 'true' }, icon), label),
    ),
  );
  top.replaceChildren(...[
    h('a', { class: 'brand', href: '#/home' }, h('img', { src: '/icon.svg', alt: '', width: 28, height: 28 }), 'Wordmates'),
    state.me.admin && h('a', { class: 'manage', href: '#/admin' }, 'Members'),
    h('a', { class: 'who', href: '#/profile', 'aria-label': `Your profile, ${state.me.name}` }, state.me.avatar, h('span', {}, state.me.name)),
  ].filter(Boolean));
}

// Keys 1 to 4 pick an answer, and Enter moves on, unless the player is typing.
window.addEventListener('keydown', (event) => {
  if (event.target.matches('input, textarea, select') || event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^[1-4]$/.test(event.key)) view.querySelectorAll('.option:not(:disabled)')[event.key - 1]?.click();
  if (event.key === 'Enter' && !event.target.closest('button, a')) view.querySelector('.next')?.click();
});
window.addEventListener('hashchange', render);
render();

