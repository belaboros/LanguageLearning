// Text helpers used by both the browser and the server.

/** Lower-case, trim, and drop punctuation so that small typing differences don't matter. */
export function normalize(text) {
  return String(text)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripAccents(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/đ/g, 'd')
    .normalize('NFC');
}

const MAX_VARIANTS = 500;

/** Replace every item with the results of `expand`, with a limit so odd input can't grow forever. */
const expandAll = (items, expand) => [...new Set(items.flatMap(expand))].slice(0, MAX_VARIANTS);

/** "lo(s)" can be "los" or "lo", and "por (la) caja" can be "por la caja" or "por caja". */
function withOptionalParts(text) {
  let variants = [text];
  while (variants.some((v) => /\([^()]*\)/.test(v))) {
    variants = expandAll(variants, (v) => [v.replace(/\(([^()]*)\)/, '$1'), v.replace(/\([^()]*\)/, '')]);
  }
  return variants;
}

/** "Mennyit kérsz/kér" is the same sentence with either word. */
function withWordChoices(text) {
  return text
    .split(/\s+/)
    .reduce((starts, word) => expandAll(starts, (s) => word.split('/').map((w) => `${s} ${w}`)), ['']);
}

/**
 * "Tenga la vuelta / el cambio" is two phrases. The second may leave out the beginning they share,
 * so "Tenga el cambio" has to be accepted too.
 */
function withPhraseChoices(text) {
  const [first, ...others] = text.split(/\s+\/\s+/);
  const start = first.split(/\s+/);
  return [first, ...others.flatMap((other) => start.map((_, n) => [...start.slice(0, n), other].join(' ')))];
}

/** Everything a student may type for a solution written the way teachers write word lists. */
function acceptedAnswers(solution) {
  const variants = expandAll(withOptionalParts(solution), withPhraseChoices);
  return [solution, ...solution.split('/'), ...expandAll(variants, withWordChoices)].map(normalize).filter(Boolean);
}

/** Compare a typed answer with the accepted solutions: 'exact', 'accent' (only accents differ) or 'wrong'. */
export function checkTyped(answer, solutions) {
  const given = normalize(answer);
  if (!given) return 'wrong';
  const accepted = solutions.flatMap(acceptedAnswers);
  if (accepted.includes(given)) return 'exact';
  const plain = stripAccents(given);
  return accepted.some((a) => stripAccents(a) === plain) ? 'accent' : 'wrong';
}

export const LIMITS = { words: 500, text: 120, title: 60 };

// Bullets as Word, PDFs and web pages put them on the clipboard. Word's round bullet is a plain "o" and a tab.
const BULLET = /^\s*(?:[·•●○◦▪▫■□‣⁃∙➢➤✓\uF0A7\uF0B7\uF0D8§*–—-]\s+|[·•●○◦▪▫■□‣⁃∙\uF0A7\uF0B7\uF0D8]|o\t\s*)/u;

/** Remove list bullets and invisible characters, and drop empty lines. */
export function cleanList(text) {
  return String(text)
    .replace(/[\uFEFF\u200B\u00AD]/g, '')
    .split(/\r\n|[\r\n\u2028\v]/)
    .map((line) => line.replace(BULLET, '').trim())
    .filter(Boolean)
    .join('\n');
}

// Tried in this order; the first one that splits the most lines wins.
const DASH = 'dash';
const SEPARATORS = ['\t', ';', '=', '|', DASH, ':', ','];

/** Split one line on a separator, honouring "quoted" CSV cells. */
function splitLine(line, separator) {
  if (separator === DASH) {
    // Only a dash with spaces around it separates, so "e-mail" stays whole. Later dashes belong to the meaning.
    const dash = line.match(/\s+[–—-]\s+/);
    return dash ? [line.slice(0, dash.index), line.slice(dash.index + dash[0].length)] : [line];
  }
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"' && (quoted || !cell.trim())) {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && line.startsWith(separator, i)) {
      cells.push(cell.trim());
      cell = '';
      i += separator.length - 1;
    } else {
      cell += line[i];
    }
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * Read a word list, one pair per line, from pasted text or a file.
 * Returns the pairs plus the lines that could not be read, so the user can fix them.
 */
export function parseWordList(text) {
  const lines = cleanList(text).split('\n').filter(Boolean);

  const isPair = (cells) => Boolean(cells[0] && cells[1]);
  let rows = lines.map((line) => [line]);
  let best = 0;
  for (const separator of SEPARATORS) {
    const candidate = lines.map((line) => splitLine(line, separator));
    const count = candidate.filter(isPair).length;
    if (count > best) {
      best = count;
      rows = candidate;
    }
  }

  const words = [];
  const skipped = [];
  const seen = new Set();
  rows.forEach((cells, i) => {
    const [foreign, native] = cells;
    if (!isPair(cells) || foreign.length > LIMITS.text || native.length > LIMITS.text) {
      skipped.push(lines[i].trim());
      return;
    }
    const key = `${normalize(foreign)}|${normalize(native)}`;
    if (seen.has(key)) return;
    seen.add(key);
    words.push({ foreign, native });
  });
  return { words, skipped };
}
