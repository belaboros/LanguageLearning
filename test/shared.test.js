import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQuestion, isPlayable, pickDistinct, seededRandom } from '../public/shared/quiz.js';
import { checkTyped, parseWordList } from '../public/shared/text.js';

test('typed answers ignore case, punctuation and spacing, and forgive accents', () => {
  assert.equal(checkTyped('  guten   morgen! ', ['Guten Morgen']), 'exact');
  assert.equal(checkTyped('la manana', ['la mañana']), 'accent');
  assert.equal(checkTyped('die strasse', ['die Straße']), 'accent');
  assert.equal(checkTyped('automobile', ['car / automobile']), 'exact');
  assert.equal(checkTyped('', ['x']), 'wrong');
  assert.equal(checkTyped('das Apfel', ['der Apfel']), 'wrong');
});

test('word lists are read with any common separator', () => {
  const expected = [{ foreign: 'der Zug', native: 'the train' }, { foreign: 'das Gleis', native: 'the platform, track' }];
  for (const text of [
    'der Zug\tthe train\ndas Gleis\tthe platform, track',
    'der Zug - the train\r\n\r\ndas Gleis - the platform, track',
    'der Zug;the train\ndas Gleis;the platform, track',
    '\uFEFFder Zug = the train\ndas Gleis = the platform, track',
    'der Zug,the train\n"das Gleis","the platform, track"',
  ]) {
    assert.deepEqual(parseWordList(text), { words: expected, skipped: [] }, text);
  }
});

test('hyphenated words are kept whole, unreadable lines are reported, duplicates are dropped', () => {
  const { words, skipped } = parseWordList('die E-Mail - the e-mail\njust one word\ndie E-Mail - the e-mail');
  assert.deepEqual(words, [{ foreign: 'die E-Mail', native: 'the e-mail' }]);
  assert.deepEqual(skipped, ['just one word']);
});

const pool = [
  ['gehen', 'to go'], ['fahren', 'to go'], ['sehen', 'to see'], ['essen', 'to eat'], ['trinken', 'to drink'], ['lesen', 'to read'],
].map(([foreign, native]) => ({ foreign, native }));

test('words sharing a meaning are never wrong options and are both accepted when typed', () => {
  for (let i = 0; i < 50; i++) {
    const q = buildQuestion(pool[0], pool, 'word', seededRandom(String(i)));
    assert.equal(q.options.length, 4);
    assert.ok(q.options.includes('gehen') && !q.options.includes('fahren'));
  }
  assert.deepEqual(buildQuestion(pool[0], pool, 'type').solutions, ['gehen', 'fahren']);
});

test('picking is repeatable and avoids ambiguous pairs', () => {
  assert.deepEqual(pickDistinct(pool, 5, seededRandom('a')), pickDistinct(pool, 5, seededRandom('a')));
  assert.equal(pickDistinct(pool, 6).length, 5);
  assert.equal(isPlayable(pool.slice(0, 4)), false);
  assert.equal(isPlayable(pool), true);
});

const SCHOOL_LIST = `Pase por (la) caja. – Fáradjon a kasszához.
·         Tenga. / Aquí tiene. – Tessék. / Itt van.
·         Tenga la vuelta / el cambio. – Itt a visszajáró.
·         queso manchego – manchego sajt (híres spanyol juhsajt)
·         la postal, sello, sobre – képeslap, bélyeg, boríték
·         Aquí lo(s)/la(s) tiene. – Itt van(nak).
·         ¿Cuánto le pongo? – Mennyit adhatok? / Mennyit kérsz/kér?
·         en total – összesen
·         no siempre resulta fácil – nem mindig könnyű
·         semejante – hasonló
·         venden los mismos artículos – ugyanazokat a termékeket árulják
·         gran surtido de alimentos – nagy élelmiszer-választék
·         producto de higiene / de belleza – higiéniai / szépségápolási termék
·         electrodomésticos – háztartási kisgépek
·         utensilios para el hogar – lakásfelszerelés
`;

test('a school list pasted from Word is read completely, without its bullets', () => {
  const { words, skipped } = parseWordList(SCHOOL_LIST);
  assert.equal(words.length, 15);
  assert.deepEqual(skipped, []);
  assert.deepEqual(words[1], { foreign: 'Tenga. / Aquí tiene.', native: 'Tessék. / Itt van.' });
  assert.deepEqual(words[4], { foreign: 'la postal, sello, sobre', native: 'képeslap, bélyeg, boríték' });
  assert.deepEqual(words[11], { foreign: 'gran surtido de alimentos', native: 'nagy élelmiszer-választék' });
});

test('other bullet styles are removed, but not dashes or letters that belong to a word', () => {
  for (const bullet of ['•\t', '- ', '* ', '\uF0B7\u00A0\u00A0', 'o\t', '•', '– ']) {
    assert.deepEqual(parseWordList(`${bullet}hola - szia - helló`).words, [{ foreign: 'hola', native: 'szia - helló' }], bullet);
  }
  assert.equal(parseWordList('o sea – vagyis').words[0].foreign, 'o sea');
});

test('typed answers accept optional parts and alternatives as teachers write them', () => {
  const accepts = (solution, answers) => {
    for (const a of answers) assert.equal(checkTyped(a, [solution]), 'exact', `${solution}: ${a}`);
  };
  accepts('Pase por (la) caja.', ['pase por la caja', 'pase por caja', 'Pase por (la) caja.']);
  accepts('Tenga. / Aquí tiene.', ['tenga', 'aquí tiene', 'tenga aquí tiene']);
  accepts('Tenga la vuelta / el cambio.', ['tenga la vuelta', 'tenga el cambio']);
  accepts('Aquí lo(s)/la(s) tiene.', ['aquí lo tiene', 'aquí los tiene', 'aquí la tiene', 'aquí las tiene']);
  accepts('producto de higiene / de belleza', ['producto de higiene', 'producto de belleza']);
  assert.equal(checkTyped('aquí tiene', ['Aquí lo(s)/la(s) tiene.']), 'wrong');
  assert.equal(checkTyped('tenga la', ['Tenga la vuelta / el cambio.']), 'wrong');
  assert.equal(checkTyped('x', ['(a)/(b) '.repeat(15)]), 'wrong'); // stays fast
});
