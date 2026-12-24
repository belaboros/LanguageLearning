// Question building, used by the solo games in the browser and by the server.
import { normalize } from './text.js';

/** Repeatable random numbers: the same seed text always gives the same sequence. */
export function seededRandom(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const wordKeys = (word) => [`f:${normalize(word.foreign)}`, `n:${normalize(word.native)}`];

/** Up to `count` random words in which no word and no meaning appears twice, beginning with `first`. */
export function pickDistinct(pool, count, random = Math.random, first = []) {
  const picked = [...first];
  const used = new Set(first.flatMap(wordKeys));
  for (const word of shuffle(pool, random)) {
    if (picked.length === count) break;
    const keys = wordKeys(word);
    if (keys.some((k) => used.has(k))) continue;
    keys.forEach((k) => used.add(k));
    picked.push(word);
  }
  return picked;
}

export const MIN_WORDS = 4;

/** A list needs four clearly different words to make a four-option question. */
export function isPlayable(pool) {
  return pickDistinct(pool, MIN_WORDS, () => 0.5).length === MIN_WORDS;
}

/**
 * Build one question.
 *  - meaning: see the foreign word, choose its meaning
 *  - word:    see the meaning, choose the foreign word
 *  - listen:  hear the foreign word, choose its meaning
 *  - type:    see the meaning, type the foreign word
 */
export function buildQuestion(word, pool, type, random = Math.random) {
  const askForeign = type === 'meaning' || type === 'listen';
  const from = askForeign ? 'foreign' : 'native';
  const to = askForeign ? 'native' : 'foreign';
  const prompt = normalize(word[from]);

  // Another word with the same prompt is just as right, so never offer it as a wrong option.
  const solutions = [
    word[to],
    ...pool.filter((w) => w !== word && normalize(w[from]) === prompt).map((w) => w[to]),
  ];
  const question = { type, prompt: word[from], solution: word[to], foreign: word.foreign, native: word.native };
  if (type === 'type') return { ...question, solutions: [...new Set(solutions)] };

  const taken = new Set(solutions.map(normalize));
  const options = [word[to]];
  for (const other of shuffle(pool, random)) {
    if (options.length === 4) break;
    const key = normalize(other[to]);
    if (taken.has(key)) continue;
    taken.add(key);
    options.push(other[to]);
  }
  return { ...question, options: shuffle(options, random) };
}
