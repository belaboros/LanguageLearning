// The web server: static files from /public and the JSON API under /api.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPlayable } from '../public/shared/quiz.js';
import { LIMITS } from '../public/shared/text.js';
import { answerDaily, dailyView, startDaily } from './daily.js';
import { attachLobby } from './lobby.js';
import { PRACTICE_CAP, weekStart } from './store.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const MAX_BODY = 256 * 1024;
const MAX_PRACTICE_ROUND = 20;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'That is too much text at once.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (body && typeof body === 'object') return body;
  } catch {
    // reported below
  }
  throw new HttpError(400, 'The request could not be read.');
}

function text(value, max, label) {
  const clean = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!clean) throw new HttpError(400, `${label} is missing.`);
  if (clean.length > max) throw new HttpError(400, `${label} can have at most ${max} characters.`);
  return clean;
}

function language(value) {
  if (typeof value !== 'string' || !/^[a-z]{2,3}$/.test(value)) throw new HttpError(400, 'Choose both languages.');
  return value;
}

function deckFields(body) {
  const foreignLang = language(body.foreignLang);
  const nativeLang = language(body.nativeLang);
  if (foreignLang === nativeLang) throw new HttpError(400, 'Choose two different languages.');
  if (!Array.isArray(body.words)) throw new HttpError(400, 'The word list is missing.');
  if (body.words.length > LIMITS.words) throw new HttpError(400, `A list can have at most ${LIMITS.words} words.`);
  const words = body.words.map((w) => ({
    foreign: text(w?.foreign, LIMITS.text, 'A word'),
    native: text(w?.native, LIMITS.text, 'A meaning'),
  }));
  if (!isPlayable(words)) throw new HttpError(400, 'A list needs at least 4 different words with different meanings.');
  return { title: text(body.title, LIMITS.title, 'The list name'), foreignLang, nativeLang, words };
}

const profile = (body) => ({ name: text(body.name, 20, 'Your name'), avatar: text(body.avatar, 8, 'Your picture') });

export function createApp(store, { roomOptions } = {}) {
  const meView = (player) => {
    const { token, lastDaily, ...rest } = player;
    return { ...rest, streak: store.currentStreak(player), points: store.pointsByPlayer()[player.id] ?? 0 };
  };

  const courseFrom = (value) => {
    if (!store.courses().includes(value)) throw new HttpError(404, 'There are no word lists for that language.');
    return value;
  };

  const need = (value, status, message) => {
    if (!value) throw new HttpError(status, message);
    return value;
  };

  const ownDeck = (id, player) => {
    const deck = need(store.deck(id), 404, 'That word list no longer exists.');
    if (deck.ownerId !== player.id) throw new HttpError(403, 'Only the person who added a list can change it.');
    return deck;
  };

  const NOT_ENOUGH = 'There are not enough words for a daily challenge yet.';

  // Every route except sign-up gets the signed-in player.
  const routes = {
    'GET /api/state': ({ player }) => ({
      me: meView(player),
      decks: store.decks.map((d) => ({ ...d, owner: store.data.players[d.ownerId]?.name ?? null })),
      courses: store.courses(),
    }),
    'PATCH /api/me': ({ player, body }) => {
      const changes = body.name === undefined ? {} : profile(body);
      if (body.course !== undefined) changes.course = courseFrom(body.course);
      store.updatePlayer(player, changes);
      return meView(player);
    },
    'POST /api/decks': ({ player, body }) => store.saveDeck(null, { ...deckFields(body), ownerId: player.id }),
    'PUT /api/decks': ({ player, body, query }) => store.saveDeck(ownDeck(query.get('id'), player), deckFields(body)),
    'DELETE /api/decks': ({ player, query }) => {
      const deck = ownDeck(query.get('id'), player);
      store.deleteDeck(deck.id);
      return {};
    },
    'GET /api/daily': ({ player, query }) =>
      need(dailyView(store, courseFrom(query.get('course')), player), 409, NOT_ENOUGH),
    'POST /api/daily/start': ({ player, body }) =>
      need(startDaily(store, courseFrom(body.course), player), 409, NOT_ENOUGH),
    'POST /api/daily/answer': ({ player, body }) => {
      const answer = typeof body.answer === 'string' ? body.answer.slice(0, 200) : '';
      return need(
        answerDaily(store, body.course, player, body.index, answer),
        409,
        'That question was already answered. Reload the page to continue.',
      );
    },
    'POST /api/practice': ({ player, body }) => {
      const correct = Math.floor(Number(body.correct));
      if (!(correct >= 0 && correct <= MAX_PRACTICE_ROUND)) throw new HttpError(400, 'That score is not valid.');
      store.addStat(player.id, 'practiceCorrect', correct);
      return { earned: store.addPoints(player.id, 'practice', correct), cap: PRACTICE_CAP };
    },
    'GET /api/leaderboard': () => ({
      week: store.leaderboard(weekStart(store.today())),
      all: store.leaderboard(),
    }),
  };

  async function api(req, url) {
    const key = `${req.method} ${url.pathname}`;
    if (key === 'POST /api/players') {
      const player = store.createPlayer(profile(await readBody(req)));
      return { token: player.token, me: meView(player) };
    }
    const route = need(Object.hasOwn(routes, key) && routes[key], 404, 'Not found.');
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    const player = need(store.playerByToken(token), 401, 'Please choose a name first.');
    const body = req.method === 'GET' ? {} : await readBody(req);
    return route({ player, body, query: url.searchParams });
  }

  async function staticFile(url, res) {
    let path;
    try {
      path = normalize(join(PUBLIC_DIR, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    } catch {
      throw new HttpError(400, 'Bad address.');
    }
    if (!path.startsWith(PUBLIC_DIR + sep) || path.includes('\0')) throw new HttpError(404, 'Not found.');
    const content = await readFile(path).catch(() => {
      throw new HttpError(404, 'Not found.');
    });
    res.writeHead(200, {
      'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) return await staticFile(url, res);
      const result = await api(req, url);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      const known = error instanceof HttpError;
      res.writeHead(known ? error.status : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: known ? error.message : 'Something went wrong on the server.' }));
    }
  });

  const lobby = attachLobby(server, store, roomOptions);
  return { server, close: () => (lobby.close(), server.close()) };
}

