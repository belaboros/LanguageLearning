// The web server: static files from /public and the JSON API under /api.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanText as text, deckFields, InputError } from '../public/shared/deck.js';
import { Auth, cleanEmail, LoginError } from './auth.js';
import { answerDaily, dailyView, startDaily } from './daily.js';
import { attachLobby } from './lobby.js';
import { sameOrigin } from './origin.js';
import { PRACTICE_CAP, weekStart } from './store.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const MAX_BODY = 256 * 1024;
const MAX_PRACTICE_ROUND = 20;
// Everyone gets all lists in one answer, and AWS Lambda can't send more than 6 MB.
const MAX_LISTS = 50;
const MAX_MEMBER_BYTES = 300 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** Lambda packs the JSON answer into JSON again, which makes quotes longer, so measure it that way. */
const sentBytes = (decks) => Buffer.byteLength(JSON.stringify(JSON.stringify(decks)));

// What the pages may load. The scripts and data all come from this server.
export const CONTENT_POLICY = "default-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

class HttpError extends InputError {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readRaw(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'That is too much text at once.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

async function readBody(req) {
  const raw = await readRaw(req);
  try {
    const body = JSON.parse(raw || '{}');
    if (body && typeof body === 'object') return body;
  } catch {
    // reported below
  }
  throw new HttpError(400, 'The request could not be read.');
}

const profile = (body) => ({ name: text(body.name, 20, 'Your name'), avatar: text(body.avatar, 8, 'Your picture') });

/**
 * Answers one HTTP request.
 * @param disconnect (playerId) => void, ends a player's live connection
 * @param log        (event, details) => void, told about sign-ins, refusals and administrators' changes
 */
export function createHandler(store, { auth, disconnect, log = () => {} }) {
  const meView = (player) => {
    const { id, name, avatar, email, suggestedName, course, stats } = player;
    return {
      ...{ id, name, avatar, email, suggestedName, course, stats },
      admin: auth.isAdmin(player),
      streak: store.currentStreak(player),
      points: store.pointsByPlayer()[id] ?? 0,
    };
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

  /** Refuse a new or longer list if it would take too much room. Making a list shorter always works. */
  const checkSpace = (player, fields, old) => {
    const deck = { ...old, ...fields };
    if (old && sentBytes([deck]) <= sentBytes([old])) return fields;
    const others = store.decks.filter((d) => d.ownerId && d !== old);
    const own = others.filter((d) => d.ownerId === player.id);
    if (!old && own.length >= MAX_LISTS) throw new HttpError(409, `You can have at most ${MAX_LISTS} lists. Delete one first.`);
    if (sentBytes([...own, deck]) > MAX_MEMBER_BYTES) throw new HttpError(409, 'Your lists have too many words together. Delete or shorten one first.');
    if (sentBytes([...others, deck]) > MAX_TOTAL_BYTES) throw new HttpError(409, 'There is no room for more words. Someone has to delete a list first.');
    return fields;
  };

  const NOT_ENOUGH = 'There are not enough words for a daily challenge yet.';

  const nameOf = (id) => store.data.players[id]?.name ?? null;

  const inviteView = ({ id, code, note, email, invitedBy, created, expires, usedBy }) => ({
    ...{ id, code, note, email, created, usedBy },
    invitedBy: nameOf(invitedBy),
    expired: !usedBy && expires < Date.now(),
  });

  // Only administrators. Checked on the server for every request, whatever the browser shows.
  const adminRoutes = {
    'GET /api/admin': () => ({
      invitations: Object.values(store.data.invitations).filter((i) => !i.usedBy).map(inviteView).reverse(),
      members: Object.values(store.data.players)
        .filter((p) => p.email)
        .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, email: p.email, joined: p.joined, blocked: Boolean(p.blocked), admin: auth.isAdmin(p) })),
    }),
    'POST /api/admin/invitations': ({ player, body }) => {
      const note = text(body.note, 40, 'The name');
      const email = body.email ? cleanEmail(text(body.email, 200, 'The email address')) : null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'That email address is not complete.');
      return inviteView(store.createInvitation({ note, email, invitedBy: player.id, mode: auth.mode }));
    },
    'DELETE /api/admin/invitations': ({ query }) => {
      const invitation = need(store.invitationById(query.get('id')), 404, 'That invitation no longer exists.');
      if (invitation.usedBy) throw new HttpError(409, 'That invitation was already used.');
      store.deleteInvitation(invitation.id);
      return {};
    },
    'POST /api/admin/access': ({ body }) => {
      const member = need(Object.hasOwn(store.data.players, body.id) && store.data.players[body.id], 404, 'That member no longer exists.');
      if (auth.isAdmin(member)) throw new HttpError(403, 'Administrators are set in the server settings.');
      store.updatePlayer(member, { blocked: Boolean(body.blocked) });
      if (member.blocked) {
        store.deleteSessionsOf(member.id);
        disconnect(member.id);
      }
      return {};
    },
  };

  // Every route gets the signed-in player.
  const routes = {
    'GET /api/state': ({ player }) => ({
      me: meView(player),
      decks: store.decks.map((d) => ({ ...d, owner: store.data.players[d.ownerId]?.name ?? null })),
      courses: store.courses(),
    }),
    'PATCH /api/me': ({ player, body }) => {
      const changes = body.name === undefined ? {} : { ...profile(body), suggestedName: undefined };
      if (body.course !== undefined) changes.course = courseFrom(body.course);
      store.updatePlayer(player, changes);
      return meView(player);
    },
    'POST /api/claim': ({ player, body }) => ({ claimed: Boolean(store.claimOldPlayer(player, body.token)) }),
    'POST /api/decks': ({ player, body }) => store.saveDeck(null, { ...checkSpace(player, deckFields(body)), ownerId: player.id }),
    'PUT /api/decks': ({ player, body, query }) => {
      const deck = ownDeck(query.get('id'), player);
      return store.saveDeck(deck, checkSpace(player, deckFields(body), deck));
    },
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
    const player = auth.playerFrom(req);

    // What the login screen needs to know, for visitors as well
    if (key === 'GET /api/session') {
      const invitation = store.invitation(url.searchParams.get('invite') ?? '');
      return {
        me: player && meView(player),
        login: auth.mode,
        invitation: invitation && { note: invitation.note, invitedBy: nameOf(invitation.invitedBy), usable: auth.usable(invitation) },
      };
    }

    // For the download on the login screen. Lists that people added are only for members.
    if (key === 'GET /api/starter') return { decks: store.decks.filter((d) => !d.ownerId) };

    need(player, 401, 'Please sign in.');
    const isAdminRoute = Object.hasOwn(adminRoutes, key);
    const route = need(isAdminRoute ? adminRoutes[key] : Object.hasOwn(routes, key) && routes[key], 404, 'Not found.');
    if (isAdminRoute && !auth.isAdmin(player)) throw new HttpError(403, 'Only administrators can do this.');
    const body = req.method === 'GET' ? {} : await readBody(req);
    // Someone who has just registered must choose a name before anything else.
    if (!player.name && !['PATCH /api/me', 'POST /api/claim'].includes(key)) throw new HttpError(403, 'Choose a name first.');
    const result = route({ player, body, query: url.searchParams });
    if (isAdminRoute && req.method !== 'GET') log('admin', { action: key, player: player.id, member: body.id, blocked: body.blocked });
    return result;
  }

  /** Signing in and out. These are page visits, so they answer with redirects. */
  async function login(req, url, res) {
    const redirect = (location, ...cookies) => {
      res.writeHead(303, { Location: location, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' });
      res.end();
    };
    const key = `${req.method} ${url.pathname}`;
    try {
      if (key === 'GET /auth/google' && auth.mode === 'google') {
        const { location, cookie } = auth.beginGoogle((url.searchParams.get('invite') ?? '').slice(0, 64));
        return redirect(location, cookie);
      }
      if (key === 'GET /auth/google/callback' && auth.mode === 'google') {
        const before = Object.keys(store.data.players).length;
        const player = await auth.finishGoogle(req, url.searchParams);
        const joined = Object.keys(store.data.players).length > before;
        log('signed-in', { player: player.id, joined, admin: auth.isAdmin(player) });
        return redirect('/', auth.startSession(player), auth.clearLogin);
      }
      if (key === 'POST /auth/test' && auth.mode === 'test') {
        const form = new URLSearchParams(await readRaw(req));
        return redirect('/', auth.startSession(auth.testLogin(form.get('email'), form.get('invite') ?? '')));
      }
      if (key === 'POST /auth/logout') {
        const player = auth.playerFrom(req);
        const cookie = auth.endSession(req);
        if (player) disconnect(player.id);
        return redirect('/', cookie);
      }
      if (key === 'POST /auth/logout-everywhere') {
        const player = auth.playerFrom(req);
        const cookie = auth.endSession(req);
        if (player) {
          store.deleteSessionsOf(player.id);
          disconnect(player.id);
          log('signed-out-everywhere', { player: player.id });
        }
        return redirect('/', cookie);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const reason = error instanceof LoginError ? error.reason : 'failed';
      if (reason === 'failed') console.error(`Login failed: ${error.message}`);
      log('refused', { path: url.pathname, reason });
      return redirect(`/#/login/${reason}`, auth.clearLogin);
    }
    throw new HttpError(404, 'Not found.');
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
      'Content-Security-Policy': CONTENT_POLICY,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
    });
    res.end(content);
  }

  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET' && !sameOrigin(req, auth.publicUrl)) throw new HttpError(403, 'Wrong origin.');
      if (url.pathname.startsWith('/auth/')) return await login(req, url, res);
      if (!url.pathname.startsWith('/api/')) return await staticFile(url, res);
      const result = await api(req, url);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } catch (error) {
      const known = error instanceof InputError;
      if (!known) console.error(error);
      if ([401, 403].includes(error.status)) log('refused', { path: String(req.url).split('?')[0].slice(0, 100), status: error.status, player: auth.playerFrom(req)?.id });
      res.writeHead(known ? error.status : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: known ? error.message : 'Something went wrong on the server.' }));
    }
  };
}

export function createApp(store, { auth: authConfig, roomOptions }) {
  const auth = new Auth(store, authConfig);
  const server = createServer(createHandler(store, { auth, disconnect: (id) => lobby.disconnect(id) }));
  const lobby = attachLobby(server, store, auth, roomOptions);
  return { server, close: () => (lobby.close(), server.close()) };
}

