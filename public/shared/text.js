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

/** "car / automobile" accepts the full text or either alternative. */
function alternatives(solution) {
  return [solution, ...solution.split('/')].map(normalize).filter(Boolean);
}

/** Compare a typed answer with the accepted solutions: 'exact', 'accent' (only accents differ) or 'wrong'. */
export function checkTyped(answer, solutions) {
  const given = normalize(answer);
  if (!given) return 'wrong';
  const accepted = solutions.flatMap(alternatives);
  if (accepted.includes(given)) return 'exact';
  const plain = stripAccents(given);
  return accepted.some((a) => stripAccents(a) === plain) ? 'accent' : 'wrong';
}

export const LIMITS = { words: 500, text: 120, title: 60 };

// Tried in this order; the first one that splits the most lines wins.
const SEPARATORS = ['\t', ';', '=', '|', ' – ', ' — ', ' - ', ':', ','];

/** Split one line on a separator, honouring "quoted" CSV cells. */
function splitLine(line, separator) {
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
  const lines = String(text)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());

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
