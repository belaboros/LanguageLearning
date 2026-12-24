// Small building blocks shared by all screens.

/** Create an element. Text is always inserted as text, so names and words can't inject HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key === 'value') el.value = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const button = (label, onclick, kind = '', props = {}) =>
  h('button', { type: 'button', class: `btn ${kind}`, onclick, ...props }, label);

export const field = (label, control, hint) =>
  h('label', { class: 'field' }, h('span', {}, label), control, hint && h('small', {}, hint));

export function select(options, value, onchange) {
  const el = h(
    'select',
    { onchange: () => onchange?.(el.value) },
    options.map(([v, label]) => h('option', { value: v }, label)),
  );
  el.value = value;
  return el;
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

/** Run an action and show any error as a message instead of failing silently. */
export async function attempt(action) {
  try {
    return await action();
  } catch (error) {
    toast(error.message);
    return undefined;
  }
}

/** A bar that empties over `limit` ms, starting part-way if some time has already gone. */
export const timerBar = (limit, remaining) =>
  h(
    'div',
    { class: 'timer', 'aria-hidden': 'true' },
    h('i', { style: { 'animation-duration': `${limit}ms`, 'animation-delay': `${remaining - limit}ms` } }),
  );

export const progressBar = (fraction, label) =>
  h(
    'div',
    { class: 'progress', role: 'img', 'aria-label': label },
    h('i', { style: { width: `${Math.round(fraction * 100)}%` } }),
  );

/** The four answer buttons. `mark` colours them once the answer is known. */
export function optionButtons(options, { onpick, choice, solution, lang, disabled }) {
  return h(
    'div',
    { class: 'options' },
    options.map((option, i) => {
      const state =
        solution !== undefined && option === solution ? 'right'
        : solution !== undefined && option === choice ? 'wrong'
        : option === choice ? 'chosen'
        : '';
      return h(
        'button',
        { type: 'button', class: `option ${state}`, lang, disabled, 'data-key': `option-${i}`, onclick: () => onpick(option) },
        h('kbd', { 'aria-hidden': 'true' }, i + 1),
        h('span', {}, option),
        state === 'right' && h('b', { class: 'mark' }, '✓'),
        state === 'wrong' && h('b', { class: 'mark' }, '✗'),
      );
    }),
  );
}

export const TASKS = {
  meaning: 'What does this mean?',
  word: 'Which word is it?',
  listen: 'What did you hear?',
  type: 'Type the word',
};

// The languages this app is mainly for come first in the menus.
const MAIN_LANGUAGES = ['de', 'en', 'es', 'hu'];
const OTHER_LANGUAGES = [
  'ar', 'bg', 'zh', 'hr', 'cs', 'da', 'nl', 'et', 'fi', 'fr', 'el', 'he', 'hi', 'id', 'ga', 'it',
  'ja', 'ko', 'la', 'lv', 'lt', 'no', 'pl', 'pt', 'ro', 'ru', 'sr', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi',
];
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
export const langName = (code) => languageNames.of(code);
const byName = (codes) => codes.map((code) => [code, langName(code)]).sort((a, b) => a[1].localeCompare(b[1]));
export const languageOptions = [...byName(MAIN_LANGUAGES), ...byName(OTHER_LANGUAGES)];
export const splitCourse = (course) => {
  const [foreignLang, nativeLang] = course.split('|');
  return { foreignLang, nativeLang };
};
export const courseName = (course) => {
  const { foreignLang, nativeLang } = splitCourse(course);
  return `${langName(foreignLang)} (from ${langName(nativeLang)})`;
};

/** Keys 1 to 4 pick an answer, and Enter moves on, unless the player is typing. */
export function answerWithKeys(view) {
  window.addEventListener('keydown', (event) => {
    if (event.target.matches('input, textarea, select') || event.metaKey || event.ctrlKey || event.altKey) return;
    if (/^[1-4]$/.test(event.key)) view.querySelectorAll('.option:not(:disabled)')[event.key - 1]?.click();
    if (event.key === 'Enter' && !event.target.closest('button, a')) view.querySelector('.next')?.click();
  });
}
