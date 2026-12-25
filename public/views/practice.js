import { api, courseDecks, currentCourse, state } from '../api.js';
import { downloadPractice } from '../download.js';
import { buildQuestion, pickDistinct, shuffle } from '../shared/quiz.js';
import { checkTyped } from '../shared/text.js';
import { canSpeak, speak } from '../speech.js';
import { attempt, button, field, h, langName, optionButtons, progressBar, select, splitCourse, TASKS } from '../ui.js';
import { feedback, typedForm } from './daily.js';

const ROUND = 10;
const PAIRS = 6;
const GAMES = [
  { id: 'choose', icon: '👆', name: 'Pick the answer', text: 'Four options, one is right' },
  { id: 'listen', icon: '👂', name: 'Listen', text: 'Hear a word, find its meaning' },
  { id: 'type', icon: '⌨️', name: 'Type it', text: 'Write the word yourself' },
  { id: 'pairs', icon: '🃏', name: 'Find the pairs', text: 'Match words with meanings' },
];

export function practiceView(root, [listId]) {
  const decks = courseDecks();
  const { foreignLang, nativeLang } = splitCourse(currentCourse());
  let deckId = decks.some((d) => d.id === listId) ? listId : 'all';

  function menu() {
    root.replaceChildren(
      h('h1', {}, 'Practice'),
      field('Words from', select([['all', `All ${langName(foreignLang)} lists`], ...decks.map((d) => [d.id, d.owner ? `${d.title} (${d.owner})` : d.title])], deckId, (v) => (deckId = v))),
      h(
        'div',
        { class: 'tiles' },
        GAMES.map((game) => {
          const silent = game.id === 'listen' && !canSpeak(foreignLang);
          return h(
            'button',
            { type: 'button', class: 'tile', onclick: () => play(game.id), disabled: silent },
            h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, game.icon),
            h('strong', {}, game.name),
            h('small', {}, silent ? `This device has no ${langName(foreignLang)} voice` : game.text),
          );
        }),
      ),
      ...(state.offline
        ? [h('p', { class: 'note' }, 'Practice in this local copy gives no points. Add your own words under Words.')]
        : [
            h('p', { class: 'note' }, 'Every right answer is one point, up to 50 a day.'),
            h(
              'section',
              { class: 'card stack' },
              h('h2', {}, 'Practise without internet'),
              h('p', {}, 'Download these games with the starter lists as one file, and open it in the browser on your computer. You can paste your own words into it. It gives no points.'),
              button('Download for local practice', () => attempt(downloadPractice)),
            ),
          ]),
    );
  }

  function play(game) {
    const pool = deckId === 'all' ? decks.flatMap((d) => d.words) : decks.find((d) => d.id === deckId).words;
    if (game === 'pairs') pairs(pool);
    else quiz(game, pool);
  }

  function quiz(game, pool) {
    const words = pickDistinct(pool, ROUND);
    const queue = [...words];
    const missed = new Set();
    let done = 0;

    function next() {
      if (!queue.length) return finish(game, words.length - missed.size, words.length, [...missed]);
      const word = queue.shift();
      const type = game === 'choose' ? (Math.random() < 0.5 ? 'meaning' : 'word') : game;
      const question = buildQuestion(word, pool, type);
      const promptLang = type === 'word' || type === 'type' ? nativeLang : foreignLang;
      const answerLang = promptLang === nativeLang ? foreignLang : nativeLang;

      const head = (revealed) => [
        h('div', { class: 'row' }, progressBar(done / words.length, `${done} of ${words.length} words done`), button('✕', menu, 'icon', { 'aria-label': 'Stop' })),
        h('p', { class: 'task' }, TASKS[type]),
        type === 'listen' && !revealed
          ? button('🔊', () => speak(word.foreign, foreignLang), 'flash listen', { 'aria-label': 'Hear it again' })
          : h('div', { class: 'flash', lang: promptLang }, question.prompt),
      ];

      const submit = (answer) => {
        const verdict = type === 'type' ? checkTyped(answer, question.solutions) : answer === question.solution ? 'exact' : 'wrong';
        const correct = verdict !== 'wrong';
        if (correct) {
          done++;
          speak(word.foreign, foreignLang);
        } else {
          // A missed word comes back later in the same round.
          missed.add(word);
          queue.push(word);
        }
        root.replaceChildren(
          ...head(true),
          question.options ? optionButtons(question.options, { choice: answer, solution: question.solution, disabled: true, lang: answerLang }) : '',
          feedback({ ...word, correct, accent: verdict === 'accent' }, foreignLang, type === 'type' && answer),
          button('Next', next, 'primary next'),
        );
        root.querySelector('.next').focus();
      };

      root.replaceChildren(...head(false), type === 'type' ? typedForm(foreignLang, submit) : optionButtons(question.options, { onpick: submit, lang: answerLang }));
      if (type === 'type') root.querySelector('input').focus();
      if (type === 'listen') speak(word.foreign, foreignLang);
    }
    next();
  }

  function pairs(pool) {
    const words = pickDistinct(pool, PAIRS);
    const columns = { foreign: shuffle(words), native: shuffle(words) };
    const solved = new Set();
    const missed = new Set();
    let picked = {};
    let wrong = null;

    const pick = (side, word) => {
      wrong = null;
      picked = { ...picked, [side]: picked[side] === word ? null : word };
      const { foreign, native } = picked;
      if (foreign && native) {
        if (foreign === native) {
          solved.add(foreign);
          speak(foreign.foreign, foreignLang);
        } else {
          missed.add(foreign);
          wrong = picked;
        }
        picked = {};
      }
      if (solved.size === words.length) return finish('pairs', words.length - missed.size, words.length, [...missed]);
      draw();
    };

    const column = (side, lang) =>
      h(
        'div',
        { class: 'column', lang },
        columns[side].map((word) =>
          h(
            'button',
            {
              type: 'button',
              class: `pair ${solved.has(word) ? 'solved' : picked[side] === word ? 'chosen' : wrong?.[side] === word ? 'wrong' : ''}`,
              disabled: solved.has(word),
              onclick: () => pick(side, word),
            },
            word[side],
          ),
        ),
      );

    function draw() {
      root.replaceChildren(
        h('div', { class: 'row' }, progressBar(solved.size / words.length, `${solved.size} of ${words.length} pairs found`), button('✕', menu, 'icon', { 'aria-label': 'Stop' })),
        h('p', { class: 'task' }, 'Tap a word, then its meaning'),
        h('div', { class: 'board' }, column('foreign', foreignLang), column('native', nativeLang)),
      );
    }
    draw();
  }

  async function finish(game, correct, total, missed) {
    const saved = !state.offline && (await attempt(() => api('POST', '/practice', { correct })));
    const points = state.offline ? null
      : !saved ? 'Your points could not be saved.'
      : saved.earned < correct ? `+${saved.earned} points. You reached today's limit of ${saved.cap} practice points.`
      : `+${saved.earned} points`;
    root.replaceChildren(
      h(
        'section',
        { class: 'card stack center' },
        h('p', { class: 'big' }, correct === total ? '🌟' : '👏'),
        h('p', { class: 'score' }, `${correct} of ${total}`),
        h('p', {}, 'right on the first try'),
        points && h('p', {}, points),
        button('Play again', () => play(game), 'primary next'),
        button('Other games', menu),
      ),
      missed.length ? h('p', { class: 'note' }, `Worth another look: ${missed.map((w) => `${w.foreign} = ${w.native}`).join(', ')}`) : '',
    );
  }

  menu();
}
