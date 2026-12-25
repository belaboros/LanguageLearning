import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { starterDecks } from '../server/starter-decks.js';
import { Store, weekStart } from '../server/store.js';

let today, store, app, base;
const COURSE = 'es|hu';
const ADMIN = 'admin@example.com';

before(async () => {
  store = new Store(null, { today: () => today });
  app = createApp(store, { auth: { testLogin: true, publicUrl: 'http://localhost', adminEmails: [ADMIN] }, roomOptions: { countdownMs: 5, revealMs: 5, raceRounds: 3, teamPairs: 4, teamHearts: 2 } });
  app.server.listen(0);
  await once(app.server, 'listening');
  base = `http://localhost:${app.server.address().port}`;
});
after(() => app.close());
beforeEach(() => (today = '2026-03-02'));

async function call(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { Cookie: cookie }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
/** Sign in with the test login. Returns where it leads and the session cookie, if any. */
async function login(email, invite = '') {
  const res = await fetch(`${base}/auth/test`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, invite }) });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('wordmates_session='))?.split(';')[0] ?? '';
  return { location: res.headers.get('location'), token: cookie };
}
/** Register an invited player and choose a name. */
const signUp = async (name) => {
  const email = `${name.toLowerCase()}-${Math.random()}@example.com`;
  store.createInvitation({ note: name, email, invitedBy: null });
  const { token } = await login(email);
  const { body } = await call(token, 'PATCH', '/api/me', { name, avatar: '🦊' });
  return { token, email, id: body.id };
};
const me = async (p) => (await call(p.token, 'GET', '/api/state')).body.me;

async function playDaily(p, wrong = 0) {
  await call(p.token, 'POST', '/api/daily/start', { course: COURSE });
  const { questions } = store.daily(COURSE);
  for (const [index, q] of questions.entries()) {
    const answer = index < wrong ? 'nope' : q.solution;
    assert.equal((await call(p.token, 'POST', '/api/daily/answer', { course: COURSE, index, answer })).status, 200);
  }
}

test('daily: same questions for all, no solutions sent, one attempt, points and ranking', async () => {
  const [a, b] = [await signUp('Ann'), await signUp('Ben')];
  const view = (await call(a.token, 'POST', '/api/daily/start', { course: COURSE })).body;
  assert.equal(view.questions.length, 10);
  assert.ok(view.questions.every((q) => !('solution' in q) && !('solutions' in q) && !('foreign' in q)));
  assert.deepEqual((await call(b.token, 'POST', '/api/daily/start', { course: COURSE })).body.questions, view.questions);

  await playDaily(a);
  await playDaily(b, 3);
  assert.equal((await call(a.token, 'POST', '/api/daily/answer', { course: COURSE, index: 0, answer: 'x' })).status, 409);
  assert.equal((await me(a)).points, 120);
  assert.equal((await me(b)).points, 70);
  const { ranking } = (await call(a.token, 'GET', `/api/daily?course=${encodeURIComponent(COURSE)}`)).body;
  assert.deepEqual(ranking.map((r) => [r.name, r.score]), [['Ann', 10], ['Ben', 7]]);
});

test('daily: school words added before the first start get in, later ones wait until tomorrow', async () => {
  today = '2026-04-01';
  const p = await signUp('Ida');
  const course = 'en|hu';
  const list = (prefix) => ({
    title: prefix, foreignLang: 'en', nativeLang: 'hu',
    words: Array.from({ length: 12 }, (_, i) => ({ foreign: `${prefix} ${i}`, native: `${prefix}hu ${i}` })),
  });
  const count = (prefix) => store.daily(course).questions.filter((q) => q.foreign.startsWith(prefix)).length;
  await call(p.token, 'GET', `/api/daily?course=${encodeURIComponent(course)}`); // only looking
  const { body: early } = await call(p.token, 'POST', '/api/decks', list('early'));
  await call(p.token, 'POST', '/api/daily/start', { course });
  const { body: late } = await call(p.token, 'POST', '/api/decks', list('late'));
  await call(p.token, 'POST', '/api/daily/start', { course });
  assert.equal(store.daily(course).questions.length, 10);
  assert.ok(count('early') >= 7);
  assert.equal(count('late'), 0);
  store.deleteDeck(early.id);
  today = '2026-04-02';
  await call(p.token, 'POST', '/api/daily/start', { course });
  assert.ok(count('late') >= 7);
  store.deleteDeck(late.id);
});

test('streak grows on consecutive days and ends after a missed day', async () => {
  const p = await signUp('Cat');
  await playDaily(p);
  today = '2026-03-03';
  assert.equal((await me(p)).streak, 1);
  await playDaily(p);
  assert.equal((await me(p)).streak, 2);
  today = '2026-03-05';
  assert.equal((await me(p)).streak, 0);
  await playDaily(p);
  assert.equal((await me(p)).streak, 1);
  assert.equal((await me(p)).stats.bestStreak, 2);
});

test('practice points stop at the daily cap, and the weekly ranking starts on Monday', async () => {
  const p = await signUp('Dan');
  today = '2026-03-08'; // Sunday
  const earned = [];
  for (let i = 0; i < 4; i++) earned.push((await call(p.token, 'POST', '/api/practice', { correct: 20 })).body.earned);
  assert.deepEqual(earned, [20, 20, 10, 0]);
  assert.equal((await call(p.token, 'POST', '/api/practice', { correct: 999 })).status, 400);
  assert.equal(weekStart(today), '2026-03-02');
  today = '2026-03-09';
  const boards = (await call(p.token, 'GET', '/api/leaderboard')).body;
  assert.ok(!boards.week.some((r) => r.name === 'Dan'));
  assert.equal(boards.all.find((r) => r.name === 'Dan').points, 50);
});

test('word lists: validation and ownership', async () => {
  const [a, b] = [await signUp('Eve'), await signUp('Fay')];
  const words = ['un', 'deux', 'trois', 'quatre'].map((foreign, i) => ({ foreign, native: `n${i}` }));
  const deck = { title: 'Numbers', foreignLang: 'fr', nativeLang: 'en', words };
  assert.equal((await call(a.token, 'POST', '/api/decks', { ...deck, words: words.slice(1) })).status, 400);
  const { body } = await call(a.token, 'POST', '/api/decks', deck);
  // Classmates see who added the list and when, and get its words to practise with.
  const shared = (await call(b.token, 'GET', '/api/state')).body.decks.find((d) => d.id === body.id);
  assert.deepEqual([shared.owner, shared.addedOn, shared.title, shared.words.length], ['Eve', today, 'Numbers', 4]);
  assert.equal((await call(b.token, 'DELETE', `/api/decks?id=${body.id}`)).status, 403);
  assert.equal((await call(a.token, 'PUT', `/api/decks?id=${body.id}`, { ...deck, title: 'New' })).body.title, 'New');
  assert.equal((await call(a.token, 'DELETE', `/api/decks?id=${body.id}`)).status, 200);
});

test('requests without a player and paths outside the public folder are refused', async () => {
  assert.equal((await call('', 'GET', '/api/state')).status, 401);
  // Visitors can download the starter lists, but not the lists of members.
  store.saveDeck(null, { title: 'Private', foreignLang: 'fr', nativeLang: 'en', ownerId: 'someone', words: [] });
  assert.deepEqual((await call('', 'GET', '/api/starter')).body.decks, starterDecks);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/`)).status, 200);
});

test('data survives a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wordmates-'));
  try {
    const file = join(dir, 'sub', 'db.json');
    const first = new Store(file);
    const player = first.createPlayer({ email: 'gil@example.com', sub: '1', suggestedName: 'Gil' });
    first.saveSession('hash', { playerId: player.id, expires: Date.now() + 1000 });
    first.saveSession('old', { playerId: player.id, expires: 1 });
    first.flush();
    assert.ok(existsSync(file));
    first.saveDeck(null, { title: 'Mine', foreignLang: 'fr', nativeLang: 'en', ownerId: player.id, words: [] });
    first.data.decks.push({ id: 'old-starter', ownerId: null, words: [] });
    first.flush();
    const second = new Store(file);
    assert.equal(second.data.players[player.id].email, 'gil@example.com');
    assert.deepEqual(Object.keys(second.data.sessions), ['hash']);
    // Own lists are kept; starter lists always match the current version of the app.
    assert.deepEqual(second.decks.map((d) => d.title), [...starterDecks.map((d) => d.title), 'Mine']);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

/** A live connection that remembers the latest room and can wait for a condition. */
async function connect(player) {
  const socket = new WebSocket(`${base.replace('http', 'ws')}/live`, { headers: { Cookie: player.token } });
  const client = { socket, room: null, errors: [], waiters: [] };
  socket.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.t === 'room') client.room = msg.room;
    if (msg.t === 'ready') client.ready = true;
    if (msg.message) client.errors.push(msg.message);
    client.waiters = client.waiters.filter((w) => !w());
  });
  client.send = (msg) => socket.send(JSON.stringify(msg));
  client.until = (condition) =>
    new Promise((resolve) => {
      const check = () => condition(client) && (resolve(client.room), true);
      if (!check()) client.waiters.push(check);
    });
  await client.until((c) => c.ready);
  return client;
}

async function openRoom(mode) {
  const players = [await signUp('Host'), await signUp('Guest')];
  const [host, guest] = [await connect(players[0]), await connect(players[1])];
  host.send({ t: 'create' });
  const { code } = await host.until((c) => c.room);
  host.send({ t: 'start' });
  await host.until((c) => c.errors.length); // needs a second player
  guest.send({ t: 'join', code: code.toLowerCase() });
  await host.until((c) => c.room.players.length === 2);
  host.send({ t: 'settings', mode });
  await guest.until((c) => c.room?.mode === mode);
  guest.send({ t: 'start' }); // ignored: not the host
  host.send({ t: 'start' });
  return { players, host, guest };
}

const DECK = () => store.deck('starter-es-hu').words;
const solve = (race) => {
  const [from, to] = race.type === 'meaning' ? ['foreign', 'native'] : ['native', 'foreign'];
  return DECK().find((w) => w[from] === race.prompt)[to];
};

test('race: the solution stays hidden until everyone answered, and the winner earns points', async () => {
  const { players, host, guest } = await openRoom('race');
  for (let round = 0; round < 3; round++) {
    const asking = (c) => c.room.phase === 'question' && c.room.race.round === round;
    await Promise.all([host.until(asking), guest.until(asking)]);
    assert.equal(host.room.race.solution, undefined);
    const right = solve(host.room.race);
    host.send({ t: 'answer', round, choice: right });
    await guest.until((c) => c.room.players[0].answered);
    assert.equal(guest.room.phase, 'question');
    guest.send({ t: 'answer', round, choice: guest.room.race.options.find((o) => o !== right) });
  }
  await host.until((c) => c.room.phase === 'finished');
  assert.equal((await me(players[0])).points, 16);
  assert.equal((await me(players[0])).stats.raceWins, 1);
  assert.equal((await me(players[1])).points, 0);
  host.socket.close();
  await guest.until((c) => c.room.hostId === players[1].id); // someone can still start the next game
  guest.socket.close();
});

test('team: nobody can finish their own word, mistakes cost hearts, all earn the same', async () => {
  const { players, host, guest } = await openRoom('team');
  await Promise.all([host, guest].map((p) => p.until((c) => c.room.phase === 'team')));
  const meaningOf = (text) => DECK().find((w) => w.foreign === text).native;
  const cards = host.room.team;
  const errors = host.errors.length;
  for (let i = 0; i < 4; i++) {
    const native = cards.native.findIndex((c) => c.text === meaningOf(cards.foreign[i].text));
    host.send({ t: 'word', index: i });
    await guest.until((c) => c.room.team.foreign[i].pickedBy.length);
    if (i === 0) {
      host.send({ t: 'meaning', index: native });
      await host.until((c) => c.errors.length > errors);
      assert.equal(host.room.team.hearts, 2);
      guest.send({ t: 'meaning', index: (native + 1) % 4 });
      await guest.until((c) => c.room.team.hearts === 1);
    }
    guest.send({ t: 'meaning', index: native });
    await guest.until((c) => c.room.team.solved === i + 1);
  }
  await host.until((c) => c.room.phase === 'finished');
  assert.equal(host.room.team.won, true);
  for (const p of players) assert.equal((await me(p)).points, 4 * 2 + 10 + 2);
  host.socket.close();
  guest.socket.close();
});

test('word lists are limited, so nobody can fill the storage', async () => {
  const p = await signUp('Hoarder');
  const words = (count, length) => Array.from({ length: count }, (_, i) => ({ foreign: `a${i}`.padEnd(length, 'x'), native: `b${i}`.padEnd(length, 'y') }));
  const deck = (count, length) => ({ title: 'Many', foreignLang: 'fr', nativeLang: 'en', words: words(count, length) });
  const add = (body) => call(p.token, 'POST', '/api/decks', body);

  const { body: long } = await add(deck(500, 120));
  assert.equal((await add(deck(500, 120))).status, 200);
  assert.equal((await add(deck(500, 120))).status, 409);
  const { body: short } = await add(deck(4, 5));
  assert.equal((await call(p.token, 'PUT', `/api/decks?id=${short.id}`, deck(500, 120))).status, 409);
  assert.equal((await call(p.token, 'PUT', `/api/decks?id=${long.id}`, deck(4, 5))).status, 200);
  let made = 3;
  while ((await add(deck(4, 5))).status === 200) made++;
  assert.equal(made, 50);
  store.data.decks = store.decks.filter((d) => d.ownerId !== p.id);

  // Many members together
  store.data.decks.push(...Array.from({ length: 32 }, (_, i) => ({ id: `big${i}`, ownerId: `other${i}`, ...deck(500, 120) })));
  assert.equal((await add(deck(4, 5))).status, 409);
  store.data.decks = store.decks.filter((d) => !d.id.startsWith('big'));
});
