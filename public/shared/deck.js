// The rules for a word list, checked by the server and by the local copy.
import { isPlayable } from './quiz.js';
import { LIMITS } from './text.js';

/** Something the user can correct. The message is shown to them. */
export class InputError extends Error {
  status = 400;
}

export function cleanText(value, max, label) {
  const clean = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!clean) throw new InputError(`${label} is missing.`);
  if (clean.length > max) throw new InputError(`${label} can have at most ${max} characters.`);
  return clean;
}

function language(value) {
  if (typeof value !== 'string' || !/^[a-z]{2,3}$/.test(value)) throw new InputError('Choose both languages.');
  return value;
}

export function deckFields(body) {
  const foreignLang = language(body.foreignLang);
  const nativeLang = language(body.nativeLang);
  if (foreignLang === nativeLang) throw new InputError('Choose two different languages.');
  if (!Array.isArray(body.words)) throw new InputError('The word list is missing.');
  if (body.words.length > LIMITS.words) throw new InputError(`A list can have at most ${LIMITS.words} words.`);
  const words = body.words.map((w) => ({
    foreign: cleanText(w?.foreign, LIMITS.text, 'A word'),
    native: cleanText(w?.native, LIMITS.text, 'A meaning'),
  }));
  if (!isPlayable(words)) throw new InputError('A list needs at least 4 different words with different meanings.');
  return { title: cleanText(body.title, LIMITS.title, 'The list name'), foreignLang, nativeLang, words };
}
