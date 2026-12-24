import { api, currentCourse, state } from '../api.js';
import { cleanList, LIMITS, parseWordList } from '../shared/text.js';
import { attempt, button, courseName, field, h, langName, languageOptions, select, splitCourse, toast } from '../ui.js';
import { wordRows } from './daily.js';

export function wordsView(root, [page, id]) {
  const deck = state.decks.find((d) => d.id === id);
  if (page === 'new') return editor(root);
  if (page === 'edit' && deck) return editor(root, deck);
  if (page === 'list' && deck) return detail(root, deck);
  return overview(root);
}

/** Switch to the list's languages and open the solo games with it selected. */
const practise = (deck) =>
  attempt(async () => {
    await api('PATCH', '/me', { course: courseOf(deck) });
    location.hash = `#/practice/${deck.id}`;
  });

const courseOf = (deck) => `${deck.foreignLang}|${deck.nativeLang}`;

const formatDate = (key) => {
  if (!key) return '–'; // lists saved before dates were recorded
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

function overview(root) {
  // Newest first; lists from the same day stay in the order they were added, latest on top.
  const uploads = state.decks
    .filter((d) => d.ownerId)
    .reverse()
    .sort((a, b) => (b.addedOn ?? '').localeCompare(a.addedOn ?? ''));
  const starters = state.decks.filter((d) => !d.ownerId);
  const courses = [...new Set(uploads.map(courseOf))];
  const table = h('div', {});

  const cell = (label, ...content) => h('td', { 'data-label': label }, ...content);
  const row = (deck) =>
    h(
      'tr',
      {},
      cell('Date', formatDate(deck.addedOn)),
      cell('Added by', deck.owner ?? '–', deck.ownerId === state.me.id && !state.offline && ' (you)'),
      cell('Learn', langName(deck.foreignLang)),
      cell('From', langName(deck.nativeLang)),
      h('td', { class: 'title' }, h('a', { href: `#/words/list/${deck.id}` }, deck.title), h('small', {}, ` ${deck.words.length} words`)),
      h('td', { class: 'action' }, button('Practise', () => practise(deck), 'small', { 'aria-label': `Practise ${deck.title}` })),
    );

  function draw(course) {
    const rows = uploads.filter((d) => course === 'all' || courseOf(d) === course);
    table.replaceChildren(
      h(
        'table',
        { class: 'uploads card' },
        h('thead', {}, h('tr', {}, ['Date', 'Added by', 'Learn', 'From', 'Title', ''].map((label) => h('th', { scope: 'col' }, label)))),
        h('tbody', {}, rows.map(row)),
      ),
    );
  }
  draw('all');

  root.append(
    h('h1', {}, 'Word lists'),
    h('a', { class: 'btn primary', href: '#/words/new' }, '＋ Add a word list'),
    h('h2', {}, state.offline ? 'Your lists' : 'From you and your classmates'),
    courses.length > 1 ? field('Show', select([['all', 'All languages'], ...courses.map((c) => [c, courseName(c)])], 'all', draw)) : '',
    uploads.length ? table : h('p', { class: 'card empty' }, state.offline ? 'Paste your school words, or open them from a file. They stay in this browser.' : 'Nobody has added a list yet. Be the first!'),
    h('h2', {}, 'Starter lists'),
    h(
      'div',
      { class: 'decks' },
      starters.map((d) =>
        h(
          'a',
          { class: 'card deck', href: `#/words/list/${d.id}` },
          h('strong', {}, d.title),
          h('small', {}, `${langName(d.foreignLang)} from ${langName(d.nativeLang)} · ${d.words.length} words`),
        ),
      ),
    ),
  );
}

function detail(root, deck) {
  const own = deck.ownerId === state.me.id;
  let sure = false;
  const remove = button('Delete', () => {
    if (!sure) {
      sure = true;
      remove.textContent = 'Really delete?';
      return;
    }
    attempt(async () => {
      await api('DELETE', `/decks?id=${deck.id}`);
      toast('List deleted.');
      location.hash = '#/words';
    });
  }, 'danger');
  root.append(
    h('a', { class: 'back', href: '#/words' }, '← Word lists'),
    h('h1', {}, deck.title),
    h('p', {}, `${langName(deck.foreignLang)} from ${langName(deck.nativeLang)} · ${deck.words.length} words`),
    deck.ownerId ? h('p', { class: 'note' }, `Added by ${deck.owner ?? 'a former player'}${deck.addedOn ? ` on ${formatDate(deck.addedOn)}` : ''}`) : '',
    h(
      'div',
      { class: 'row start' },
      button('🎯 Practise these words', () => practise(deck), 'primary'),
      own && h('a', { class: 'btn', href: `#/words/edit/${deck.id}` }, 'Edit'),
      own && remove,
    ),
    wordRows(deck.words, deck.foreignLang),
  );
}

/** School exports are often not UTF-8, so fall back to the usual Windows encoding. */
async function readTextFile(file) {
  const bytes = await file.arrayBuffer();
  const start = new Uint8Array(bytes.slice(0, 4));
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if ((start[0] === 0x50 && start[1] === 0x4b) || (start[0] === 0x25 && start[1] === 0x50)) {
    throw new Error('Excel, Word and PDF files are not supported yet. Save the list as CSV or text, or paste it.');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const schoolTitle = () => `School words, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;

function editor(root, deck) {
  const course = splitCourse(currentCourse() ?? 'es|hu');
  const title = h('input', { maxlength: LIMITS.title, required: true, value: deck?.title ?? schoolTitle() });
  const foreignLang = select(languageOptions, deck?.foreignLang ?? course.foreignLang, () => preview());
  const nativeLang = select(languageOptions, deck?.nativeLang ?? course.nativeLang, () => preview());
  const list = h('textarea', {
    rows: 10,
    spellcheck: 'false',
    placeholder: 'queso manchego – manchego sajt\nen total – összesen',
    value: deck?.words.map((w) => `${w.foreign}\t${w.native}`).join('\n') ?? '',
    oninput: (event) => {
      if (event.inputType === 'insertFromPaste') list.value = cleanList(list.value);
      preview();
    },
  });
  const result = h('div', { class: 'preview', 'aria-live': 'polite' });
  let parsed;

  function preview() {
    parsed = parseWordList(list.value);
    const { words, skipped } = parsed;
    if (!list.value.trim()) return result.replaceChildren();
    result.replaceChildren(
      h('p', {}, h('strong', {}, `${words.length} ${words.length === 1 ? 'word' : 'words'} found`)),
      words.length
        ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, langName(foreignLang.value)), h('th', {}, langName(nativeLang.value)))), h('tbody', {}, words.slice(0, 5).map((w) => h('tr', {}, h('td', {}, w.foreign), h('td', {}, w.native)))))
        : '',
      words.length > 5 ? h('small', {}, `and ${words.length - 5} more`) : '',
      words.length ? button('⇄ Swap the two sides', swap, 'quiet') : '',
      skipped.length ? h('p', { class: 'warning' }, `Not understood, so left out: ${skipped.slice(0, 5).join(' · ')}${skipped.length > 5 ? ` and ${skipped.length - 5} more` : ''}`) : '',
    );
  }

  function swap() {
    list.value = parsed.words.map((w) => `${w.native}\t${w.foreign}`).join('\n');
    preview();
  }

  function fill(text, name) {
    list.value = cleanList(text);
    if (name && title.value === schoolTitle()) title.value = name.slice(0, LIMITS.title);
    preview();
  }

  const paste = () =>
    attempt(async () => {
      let text;
      try {
        text = await navigator.clipboard.readText();
      } catch {
        // Browsers only allow this on localhost or HTTPS, and only if the user agrees.
        list.focus();
        throw new Error('The browser did not allow that. Paste into the box with Ctrl+V or ⌘V.');
      }
      if (!text.trim()) throw new Error('The clipboard has no text.');
      fill(text);
    });

  const load = (file) => file && attempt(async () => fill(await readTextFile(file), file.name.replace(/\.[^.]+$/, '')));

  const file = h('input', {
    type: 'file',
    accept: '.txt,.csv,.tsv,text/plain,text/csv',
    class: 'visually-hidden',
    onchange: () => {
      load(file.files[0]);
      file.value = '';
    },
  });

  const save = (event) => {
    event.preventDefault();
    preview();
    attempt(async () => {
      const fields = { title: title.value, foreignLang: foreignLang.value, nativeLang: nativeLang.value, words: parsed.words };
      const saved = deck ? await api('PUT', `/decks?id=${deck.id}`, fields) : await api('POST', '/decks', fields);
      // Switch to the language of the new list, so it shows up in the games right away.
      await api('PATCH', '/me', { course: courseOf(saved) });
      toast(`Saved ${saved.words.length} words.`);
      location.hash = `#/words/list/${saved.id}`;
    });
  };

  root.append(
    h('a', { class: 'back', href: deck ? `#/words/list/${deck.id}` : '#/words' }, '← Back'),
    h('h1', {}, deck ? 'Edit word list' : 'Add a word list'),
    h(
      'form',
      {
        class: 'card stack',
        onsubmit: save,
        ondragover: (event) => event.preventDefault(),
        ondrop: (event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          load(event.dataTransfer.files[0]);
        },
      },
      field('Name', title),
      h('div', { class: 'two' }, field('Language to learn', foreignLang), field('Language you know', nativeLang)),
      h('div', { class: 'row start' }, button('📋 Paste from clipboard', paste), h('label', { class: 'btn' }, '📄 Open a file', file)),
      field('Words', list, 'One pair per line: the word to learn first, then its meaning. Bullets are removed. Separate the two with a dash, tab, semicolon, comma or equals sign.'),
      result,
      h('button', { class: 'btn primary', type: 'submit' }, 'Save list'),
    ),
  );
  preview();
}
