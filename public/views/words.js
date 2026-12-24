import { api, currentCourse, state } from '../api.js';
import { LIMITS, parseWordList } from '../shared/text.js';
import { attempt, button, field, h, langName, languageOptions, select, splitCourse, toast } from '../ui.js';
import { wordRows } from './daily.js';

export function wordsView(root, [page, id]) {
  const deck = state.decks.find((d) => d.id === id);
  if (page === 'new') return editor(root);
  if (page === 'edit' && deck) return editor(root, deck);
  if (page === 'list' && deck) return detail(root, deck);
  return overview(root);
}

function overview(root) {
  root.append(
    h('h1', {}, 'Word lists'),
    h('a', { class: 'btn primary', href: '#/words/new' }, '＋ Add a word list'),
    h(
      'div',
      { class: 'decks' },
      state.decks.map((d) =>
        h(
          'a',
          { class: 'card deck', href: `#/words/list/${d.id}` },
          h('strong', {}, d.title),
          h('small', {}, `${langName(d.foreignLang)} → ${langName(d.nativeLang)} · ${d.words.length} words`),
          h('small', {}, d.owner ? `Added by ${d.owner}` : 'Starter list'),
        ),
      ),
    ),
    h('p', { class: 'note' }, 'Everyone can play with every list.'),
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
    h('p', {}, `${langName(deck.foreignLang)} → ${langName(deck.nativeLang)} · ${deck.words.length} words`),
    own && h('div', { class: 'row start' }, h('a', { class: 'btn', href: `#/words/edit/${deck.id}` }, 'Edit'), remove) || '',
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

function editor(root, deck) {
  const course = splitCourse(currentCourse() ?? 'de|en');
  const title = h('input', { maxlength: LIMITS.title, required: true, value: deck?.title ?? '', placeholder: 'Unit 3: At the station' });
  const foreignLang = select(languageOptions, deck?.foreignLang ?? course.foreignLang);
  const nativeLang = select(languageOptions, deck?.nativeLang ?? course.nativeLang);
  const list = h('textarea', {
    rows: 10,
    spellcheck: 'false',
    placeholder: 'der Bahnhof - the station\nder Zug - the train',
    value: deck?.words.map((w) => `${w.foreign}\t${w.native}`).join('\n') ?? '',
    oninput: preview,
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
        ? h('table', {}, h('tbody', {}, words.slice(0, 5).map((w) => h('tr', {}, h('td', {}, w.foreign), h('td', {}, w.native)))))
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
    list.value = text;
    if (name && !title.value) title.value = name.slice(0, LIMITS.title);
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
      await api('PATCH', '/me', { course: `${saved.foreignLang}|${saved.nativeLang}` });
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
      field('Words', list, 'One pair per line: the word to learn first, then its meaning. Separate them with a tab, dash, semicolon, comma or equals sign.'),
      result,
      h('button', { class: 'btn primary', type: 'submit' }, 'Save list'),
    ),
  );
  preview();
}
