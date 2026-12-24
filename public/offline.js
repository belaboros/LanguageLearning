// Starts the downloaded practice file: the practice games, with the word lists stored in the page.
import { currentCourse, state } from './api.js';
import { answerWithKeys, courseName, field, h, select } from './ui.js';
import { practiceView } from './views/practice.js';

const { decks, courses, course } = JSON.parse(document.getElementById('data').textContent);
Object.assign(state, { decks, courses, me: { course }, offline: true });

const view = document.getElementById('view');
const games = h('div', { class: 'screen' });

function show() {
  window.speechSynthesis?.cancel();
  practiceView(games, []);
}
const choose = (value) => {
  state.me.course = value;
  show();
};
view.append(
  h('div', { class: 'screen' }, field("I'm learning", select(courses.map((c) => [c, courseName(c)]), currentCourse(), choose))),
  games,
);
answerWithKeys(view);

// The listening game needs to know the device's voices, which some browsers load a moment later.
const synth = window.speechSynthesis;
if (synth && !synth.getVoices().length) {
  await new Promise((resolve) => {
    synth.addEventListener('voiceschanged', resolve, { once: true });
    setTimeout(resolve, 1000);
  });
}
show();
