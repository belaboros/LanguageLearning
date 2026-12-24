// Starts the downloaded local copy: the practice games and word lists, without a server.
// The starter lists are stored in the page, and the user's own lists in this browser.
import { answerLocally, currentCourse, state } from './api.js';
import { deckFields } from './shared/deck.js';
import { answerWithKeys, attempt, courseName, field, h, select, toast } from './ui.js';
import { practiceView } from './views/practice.js';
import { wordsView } from './views/words.js';

const STORAGE_KEY = 'wordmates-local';
const ME = 'me';
const starter = JSON.parse(document.getElementById('data').textContent);
const view = document.getElementById('view');
const nav = document.getElementById('nav');

let saved = { course: starter.course, decks: [] };

function load() {
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? saved;
  } catch {
    // Storage is switched off. Lists then last until the page is closed.
  }
  const decks = [...starter.decks, ...saved.decks];
  const courses = [...new Set(decks.map((d) => `${d.foreignLang}|${d.nativeLang}`))];
  Object.assign(state, { decks, courses, me: { id: ME, course: saved.course }, offline: true });
}

function save(changes) {
  load(); // another tab may have added something
  saved = { ...saved, ...changes(saved) };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    toast('This browser can’t keep your lists. They are gone when you close this page.');
  }
  // Not load(), which would lose the change if it couldn't be stored
  state.decks = [...starter.decks, ...saved.decks];
}

/** The few server requests that the practice and word list screens make. */
answerLocally((method, path, body) => {
  const [route, id] = path.split('?id=');
  const others = (decks) => decks.filter((d) => d.id !== id);
  if (`${method} ${route}` === 'PATCH /me') return save(() => ({ course: body.course }));
  if (`${method} ${route}` === 'DELETE /decks') return save(({ decks }) => ({ decks: others(decks) }));
  const old = saved.decks.find((d) => d.id === id);
  const deck = {
    id: `own-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    addedOn: new Date().toLocaleDateString('sv'), // YYYY-MM-DD
    ...old,
    ...deckFields(body),
    ownerId: ME,
    owner: 'you',
  };
  save(({ decks }) => ({ decks: old ? decks.map((d) => (d.id === id ? deck : d)) : [...decks, deck] }));
  return deck;
});

function render() {
  window.speechSynthesis?.cancel();
  load();
  const [name, ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const words = name === 'words';
  nav.replaceChildren(
    ...[['practice', '🎯', 'Practice', !words], ['words', '🗂️', 'Words', words]].map(([id, icon, label, current]) =>
      h('a', { href: `#/${id}`, 'aria-current': current ? 'page' : null }, h('span', { 'aria-hidden': 'true' }, icon), label),
    ),
  );
  const root = h('div', { class: 'screen' });
  window.scrollTo(0, 0);
  if (words) {
    view.replaceChildren(root);
    return wordsView(root, params);
  }
  const choose = (course) =>
    attempt(async () => {
      save(() => ({ course }));
      if (location.hash === '#/practice') render();
      else location.hash = '#/practice';
    });
  const course = field("I'm learning", select(state.courses.map((c) => [c, courseName(c)]), currentCourse(), choose));
  view.replaceChildren(h('div', { class: 'screen' }, course), root);
  practiceView(root, params);
}

answerWithKeys(view);
window.addEventListener('hashchange', render);

// The listening game needs to know the device's voices, which some browsers load a moment later.
const synth = window.speechSynthesis;
if (synth && !synth.getVoices().length) {
  await new Promise((resolve) => {
    synth.addEventListener('voiceschanged', resolve, { once: true });
    setTimeout(resolve, 1000);
  });
}
render();
