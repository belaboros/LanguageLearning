// The daily challenge: the same questions for everyone, one attempt each, marked by the server.
import { buildQuestion, isPlayable, pickDistinct, seededRandom } from '../public/shared/quiz.js';
import { checkTyped } from '../public/shared/text.js';

const QUESTION_COUNT = 10;
const TYPES = ['meaning', 'word', 'meaning', 'type', 'word'];
const POINTS_PER_ANSWER = 10;
const PERFECT_BONUS = 20;

/** Today's challenge. It is fixed on first use, so lists added later count from tomorrow. */
function getOrCreate(store, course) {
  const existing = store.daily(course);
  if (existing) return existing;
  const pool = store.courseWords(course);
  if (!isPlayable(pool)) return null;
  const random = seededRandom(`${store.today()}|${course}`);
  const questions = pickDistinct(pool, QUESTION_COUNT, random).map((word, i) =>
    buildQuestion(word, pool, TYPES[i % TYPES.length], random),
  );
  return store.saveDaily(course, { questions, attempts: {} });
}

const scoreOf = (attempt) => attempt.results.filter((r) => r.correct).length;

/** What a player may see: questions without their solutions, and today's finished results. */
export function dailyView(store, course, player) {
  const daily = getOrCreate(store, course);
  if (!daily) return null;
  const attempt = daily.attempts[player.id];
  const ranking = Object.entries(daily.attempts)
    .filter(([id, a]) => a.finishedAt && store.data.players[id])
    .map(([id, a]) => ({
      id,
      name: store.data.players[id].name,
      avatar: store.data.players[id].avatar,
      score: scoreOf(a),
      seconds: Math.round((a.finishedAt - a.startedAt) / 1000),
    }))
    .sort((a, b) => b.score - a.score || a.seconds - b.seconds);
  return {
    date: store.today(),
    course,
    total: daily.questions.length,
    started: Boolean(attempt),
    finished: Boolean(attempt?.finishedAt),
    results: attempt?.results ?? [],
    points: attempt?.points ?? 0,
    questions: attempt ? daily.questions.map(({ type, prompt, options }) => ({ type, prompt, options })) : [],
    ranking,
  };
}

export function startDaily(store, course, player) {
  const daily = getOrCreate(store, course);
  if (!daily) return null;
  if (!daily.attempts[player.id]) {
    daily.attempts[player.id] = { startedAt: Date.now(), finishedAt: null, results: [], points: 0 };
    store.changed();
  }
  return dailyView(store, course, player);
}

/** Mark one answer. Returns null when it is not the question the player is on. */
export function answerDaily(store, course, player, index, answer) {
  const daily = store.daily(course);
  const attempt = daily?.attempts[player.id];
  if (!attempt || attempt.finishedAt || index !== attempt.results.length) return null;

  const question = daily.questions[index];
  const verdict =
    question.type === 'type'
      ? checkTyped(answer, question.solutions)
      : answer === question.solution
        ? 'exact'
        : 'wrong';
  const result = {
    correct: verdict !== 'wrong',
    accent: verdict === 'accent',
    answer,
    solution: question.solution,
    foreign: question.foreign,
    native: question.native,
  };
  attempt.results.push(result);

  if (attempt.results.length === daily.questions.length) {
    const score = scoreOf(attempt);
    const perfect = score === daily.questions.length;
    attempt.finishedAt = Date.now();
    attempt.points = score * POINTS_PER_ANSWER + (perfect ? PERFECT_BONUS : 0);
    store.addPoints(player.id, 'daily', attempt.points);
    store.recordDaily(player, perfect);
  }
  store.changed();
  return result;
}
