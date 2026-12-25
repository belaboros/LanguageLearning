import { api, currentCourse, state } from '../api.js';
import { speak } from '../speech.js';
import { attempt, button, courseName, h, optionButtons, progressBar, splitCourse, TASKS, toast } from '../ui.js';

export async function dailyView(root, _params, reload) {
  const course = currentCourse();
  const { foreignLang, nativeLang } = splitCourse(course);
  let daily = await api('GET', `/daily?course=${encodeURIComponent(course)}`);

  const start = () =>
    attempt(async () => {
      daily = await api('POST', '/daily/start', { course });
      ask();
    });

  function intro() {
    root.replaceChildren(
      h('h1', {}, "Today's challenge"),
      h(
        'section',
        { class: 'card stack center' },
        h('p', { class: 'big' }, '📅'),
        h('p', {}, `${daily.total} questions in ${courseName(course)}. Everyone gets the same ones, and you have one try.`),
        h('p', {}, '10 points for each right answer, and 20 extra if you get them all.'),
        button(daily.started ? 'Continue' : 'Start', start, 'primary'),
      ),
      ranking(),
    );
  }

  function ask() {
    const index = daily.results.length;
    const question = daily.questions[index];
    const toForeign = question.type !== 'meaning';
    let sent = false;

    const submit = (answer) => {
      if (sent) return;
      sent = true;
      attempt(async () => {
        try {
          show(await api('POST', '/daily/answer', { course, index, answer }), answer);
        } finally {
          sent = false;
        }
      });
    };

    const head = () => [
      progressBar(daily.results.length / daily.total, `Question ${index + 1} of ${daily.total}`),
      h('p', { class: 'task' }, `${index + 1} of ${daily.total} · ${TASKS[question.type]}`),
      h('div', { class: 'flash', lang: toForeign ? nativeLang : foreignLang }, question.prompt),
    ];

    if (question.type === 'type') {
      root.replaceChildren(...head(), typedForm(foreignLang, submit));
      root.querySelector('input').focus();
    } else {
      root.replaceChildren(...head(), optionButtons(question.options, { onpick: submit, lang: toForeign ? foreignLang : nativeLang }));
    }

    function show(result, answer) {
      daily.results.push(result);
      if (result.correct) speak(result.foreign, foreignLang);
      const last = daily.results.length === daily.total;
      root.replaceChildren(
        ...head(),
        question.options &&
          optionButtons(question.options, { choice: answer, solution: result.solution, disabled: true, lang: toForeign ? foreignLang : nativeLang }) || '',
        feedback(result, foreignLang, question.type === 'type' && answer),
        button(last ? 'See result' : 'Next', last ? reload : ask, 'primary next'),
      );
      root.querySelector('.next').focus();
    }
  }

  function ranking() {
    if (!daily.ranking.length) return '';
    return h(
      'section',
      { class: 'stack' },
      h('h2', {}, 'Finished today'),
      h(
        'ol',
        { class: 'ranking card' },
        daily.ranking.map((r, i) =>
          h(
            'li',
            { class: r.id === state.me.id ? 'me' : '' },
            h('b', { class: 'place' }, i + 1),
            h('span', { class: 'avatar' }, r.avatar),
            h('span', { class: 'name' }, r.name),
            h('small', {}, r.seconds < 60 ? `${r.seconds} s` : `${Math.floor(r.seconds / 60)} min ${r.seconds % 60} s`),
            h('strong', {}, `${r.score}/${daily.total}`),
          ),
        ),
      ),
    );
  }

  function finished() {
    const score = daily.results.filter((r) => r.correct).length;
    root.replaceChildren(
      h('h1', {}, "Today's challenge"),
      h(
        'section',
        { class: 'card stack center' },
        h('p', { class: 'big' }, score === daily.total ? '💎' : '🎉'),
        h('p', { class: 'score' }, `${score} of ${daily.total}`),
        h('p', {}, `You earned ${daily.points} points. A new challenge starts tomorrow.`),
      ),
      ranking(),
      h('h2', {}, 'Your answers'),
      wordRows(daily.results.map((r) => ({ ...r, mark: r.correct ? '✓' : '✗' })), foreignLang),
    );
  }

  if (daily.finished) finished();
  else intro();
}

/** The box for typing a word. An empty answer is not sent by accident. */
export function typedForm(lang, submit) {
  const input = h('input', { lang, 'aria-label': 'Your answer', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', maxlength: 200 });
  return h(
    'form',
    {
      class: 'typed',
      onsubmit: (event) => {
        event.preventDefault();
        if (input.value.trim()) submit(input.value);
        else toast("Type your answer, or choose “I don't know”.");
      },
    },
    input,
    h('button', { class: 'btn primary', type: 'submit' }, 'Check'),
    button("I don't know", () => submit(''), 'quiet'),
  );
}

export const feedback = (result, lang, typed) =>
  h(
    'div',
    { class: `feedback ${result.correct ? 'right' : 'wrong'}`, role: 'status' },
    h('strong', {}, result.accent ? 'Right, but mind the accents:' : result.correct ? 'Right!' : 'Not quite:'),
    h('p', {}, h('span', { lang }, result.foreign), ` = ${result.native}`),
    !result.correct && typed && h('small', {}, `You wrote: ${typed}`),
    button('🔊', () => speak(result.foreign, lang), 'icon', { 'aria-label': 'Hear it' }),
  );

export const wordRows = (words, lang) =>
  h(
    'ul',
    { class: 'words card' },
    words.map((w) =>
      h(
        'li',
        {},
        w.mark && h('b', { class: w.mark === '✓' ? 'yes' : 'no' }, w.mark),
        h('span', { lang }, w.foreign),
        h('span', { class: 'native' }, w.native),
        button('🔊', () => speak(w.foreign, lang), 'icon', { 'aria-label': `Hear ${w.foreign}` }),
      ),
    ),
  );
