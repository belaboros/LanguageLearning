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
