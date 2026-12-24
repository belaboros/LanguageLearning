// Packs the practice games and word lists into one HTML file that works without a server.
import { api, refresh, state } from './api.js';
import { h } from './ui.js';

const PREFIX = 'wordmates';

async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('The download could not be prepared. Please try again.');
  return response.text();
}
const dataUrl = (type, text) => `data:${type};charset=utf-8,${encodeURIComponent(text)}`;
/** JSON that can't end the script element it is in, whatever a word list contains. */
const embed = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

/**
 * A module and everything it imports, as an import map with the code inside. Relative imports
 * don't work between data addresses, so each one becomes a name in the map.
 */
async function pack(entry) {
  const imports = {};
  const visit = async (url) => {
    const name = PREFIX + url.pathname;
    if (name in imports) return;
    imports[name] = null;
    const source = await read(url);
    const needed = [];
    const code = source.replace(/(\bfrom\s+)'(\.[^']+)'/g, (_, from, path) => {
      const target = new URL(path, url);
      needed.push(target);
      return `${from}'${PREFIX}${target.pathname}'`;
    });
    imports[name] = dataUrl('text/javascript', code);
    await Promise.all(needed.map(visit));
  };
  await visit(entry);
  return { imports };
}

/** Members get everyone's lists, including those just added. Visitors get the starter lists. */
async function wordLists() {
  if (!state.me) return (await api('GET', '/starter')).decks;
  await refresh();
  return state.decks;
}

export async function practiceFile() {
  const decks = await wordLists();
  const entry = new URL('./offline.js', import.meta.url);
  const [modules, css, icon] = await Promise.all([pack(entry), read('/style.css'), read('/icon.svg')]);
  const data = {
    course: state.me?.course,
    courses: [...new Set(decks.map((d) => `${d.foreignLang}|${d.nativeLang}`))],
    // The file may be passed on, so it doesn't name who added a list.
    decks: decks.map(({ id, title, foreignLang, nativeLang, words }) => ({ id, title, foreignLang, nativeLang, words })),
  };
  const iconUrl = dataUrl('image/svg+xml', icon).replace(/'/g, '%27');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wordmates practice</title>
<link rel="icon" href="${iconUrl}">
<style>${css}</style>
<script type="importmap">${embed(modules)}</script>
</head>
<body>
<header id="top"><span class="brand row"><img src="${iconUrl}" alt="" width="28" height="28"><strong>Wordmates practice</strong></span></header>
<main id="view" tabindex="-1"></main>
<div id="toast" role="status" aria-live="polite"></div>
<noscript>This file needs JavaScript.</noscript>
<script type="application/json" id="data">${embed(data)}</script>
<script>
if (!window.HTMLScriptElement?.supports?.('importmap')) document.getElementById('view').textContent = 'Please open this file in a newer browser.';
</script>
<script type="module">import '${PREFIX}${entry.pathname}';</script>
</body>
</html>
`;
}

export async function downloadPractice() {
  const url = URL.createObjectURL(new Blob([await practiceFile()], { type: 'text/html' }));
  const today = new Date().toLocaleDateString('sv'); // YYYY-MM-DD
  h('a', { href: url, download: `wordmates-practice-${today}.html` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
