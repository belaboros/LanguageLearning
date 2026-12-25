// The AWS version, run against an imitation of API Gateway, Lambda and S3.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createAwsApp } from '../aws/app.js';
import { Conflict, MemoryBlobs, update } from '../aws/blobs.js';
import { createEmulator } from '../aws/emulator.js';
import { CONTENT_POLICY } from '../server/app.js';

const ADMIN = 'admin@example.com';
const COURSE = 'es|hu';
const logged = [];
let aws, base, admin;

before(async () => {
  aws = createEmulator({
    auth: { testLogin: true, publicUrl: 'http://localhost', adminEmails: [ADMIN] },
    log: (event, details) => logged.push({ event, ...details }),
    roomOptions: { countdownMs: 5, questionMs: 400, revealMs: 5, raceRounds: 2, teamPairs: 4, teamHearts: 2 },
  });
  aws.server.listen(0);
  await once(aws.server, 'listening');
  base = `http://localhost:${aws.server.address().port}`;
  admin = await login(ADMIN);
  await call(admin, 'PATCH', '/api/me', { name: 'Admin', avatar: '🦊' });
});
after(() => {
  aws.close();
  assert.deepEqual(aws.errors, []);
});

const db = async () => (await aws.dataBlobs.get('db.json')).value;

async function call(cookie, method, path, body) {
  const res = await fetch(base + path, { method, headers: { Cookie: cookie }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function login(email, invite = '') {
  const res = await fetch(`${base}/auth/test`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, invite }) });
  return res.headers.getSetCookie().find((c) => c.startsWith('wordmates_session='))?.split(';')[0] ?? '';
}
async function signUp(name) {
  const { code } = (await call(admin, 'POST', '/api/admin/invitations', { note: name })).body;
  const cookie = await login(`${name}@example.com`.toLowerCase(), code);
  return { cookie, id: (await call(cookie, 'PATCH', '/api/me', { name, avatar: '🐸' })).body.id };
}
const me = async (p) => (await call(p.cookie, 'GET', '/api/state')).body.me;

async function connect({ cookie }) {
  const socket = new WebSocket(`${base.replace('http', 'ws')}/live`, { headers: { Cookie: cookie } });
  const client = { socket, room: null, messages: [], checks: new Set() };
  client.send = (message) => socket.send(JSON.stringify(message));
  client.until = (condition) =>
    new Promise((resolve) => {
      const check = () => condition(client) && (client.checks.delete(check), resolve(client.room));
      client.checks.add(check);
      check();
    });
  client.got = (t) => client.until((c) => c.messages.some((m) => m.t === t));
  socket.on('message', (raw) => {
    const message = JSON.parse(raw);
    client.messages.push(message);
    if (message.t === 'room' && !(message.room.version < client.room?.version)) client.room = message.room;
    for (const check of client.checks) check();
  });
  await once(socket, 'open');
  client.send({ t: 'hello' });
  return client;
}

async function openRoom(mode, ...players) {
  const clients = await Promise.all(players.map(connect));
  const [host, ...guests] = clients;
  await Promise.all(clients.map((c) => c.got('ready')));
  host.send({ t: 'create', deckId: 'starter-es-hu' });
  const { code } = await host.until((c) => c.room);
  for (const guest of guests) guest.send({ t: 'join', code: code.toLowerCase() });
  await host.until((c) => c.room.players.length === players.length);
  host.send({ t: 'settings', mode });
  await host.until((c) => c.room.mode === mode);
  host.send({ t: 'start' });
  return clients;
}

test('simultaneous changes are all kept', async () => {
  const blobs = new MemoryBlobs();
  await assert.rejects(blobs.put('x', 1, { ifTag: 5 }), Conflict);
  await Promise.all(Array.from({ length: 8 }, () => update(blobs, 'x', (n) => ({ save: n + 1 }))));
  assert.equal((await blobs.get('x')).value, 8);
});

test('five classmates finish their daily challenge at the same moment', async () => {
  const players = await Promise.all(['A1', 'A2', 'A3', 'A4', 'A5'].map(signUp));
  await Promise.all(players.map((p) => call(p.cookie, 'POST', '/api/daily/start', { course: COURSE })));
  const { questions } = Object.entries((await db()).dailies).find(([key]) => key.endsWith(COURSE))[1];
  for (const [index, q] of questions.entries()) {
    const answers = await Promise.all(players.map((p) => call(p.cookie, 'POST', '/api/daily/answer', { course: COURSE, index, answer: q.solution })));
    assert.deepEqual(answers.map((a) => a.status), [200, 200, 200, 200, 200]);
  }
  const { week } = (await call(players[0].cookie, 'GET', '/api/leaderboard')).body;
  assert.deepEqual(week.filter((r) => /^A\d$/.test(r.name)).map((r) => r.points), [120, 120, 120, 120, 120]);
});

test('race: simultaneous answers all count, and the timer ends a round nobody finishes', async () => {
  const players = [await signUp('Host'), await signUp('Guest'), await signUp('Third')];
  const clients = await openRoom('race', ...players);
  const words = (await call(admin, 'GET', '/api/state')).body.decks.find((d) => d.id === 'starter-es-hu').words;
  const asking = (round) => (c) => c.room.phase === 'question' && c.room.race.round === round;
  await Promise.all(clients.map((c) => c.until(asking(0))));
  const { race } = clients[0].room;
  assert.equal(race.solution, undefined);
  const word = words.find((w) => w.foreign === race.prompt || w.native === race.prompt);
  for (const c of clients) c.send({ t: 'answer', round: 0, choice: race.options.includes(word.native) ? word.native : word.foreign });
  await clients[0].until(asking(1));
  await clients[0].until((c) => c.room.phase === 'finished');
  assert.ok(clients[0].room.players.every((p) => p.score > 500));
  await Promise.all(aws.timers);
  // 2 for one right answer, and 10 more for the winner
  const points = await Promise.all(players.map(async (p) => (await me(p)).points));
  assert.ok(points.every((p) => p === 2 || p === 12) && points.includes(12), String(points));
  clients.forEach((c) => c.socket.close());
});

test('team: words are matched together, and everyone earns the same', async () => {
  const players = [await signUp('Tia'), await signUp('Tom')];
  const [host, guest] = await openRoom('team', ...players);
  await host.until((c) => c.room.phase === 'team');
  const words = (await call(admin, 'GET', '/api/state')).body.decks.find((d) => d.id === 'starter-es-hu').words;
  for (let i = 0; i < 4; i++) {
    host.send({ t: 'word', index: i });
    await guest.until((c) => c.room.team?.foreign[i].pickedBy.length);
    const { native } = words.find((w) => w.foreign === guest.room.team.foreign[i].text);
    guest.send({ t: 'meaning', index: guest.room.team.native.findIndex((c) => c.text === native) });
    await host.until((c) => c.room.team.solved === i + 1);
  }
  assert.equal((await host.until((c) => c.room.phase === 'finished')).team.won, true);
  assert.deepEqual([(await me(players[0])).points, (await me(players[1])).points], [22, 22]);

  // Leaving is seen by the others, and coming back works.
  const { code } = guest.room;
  guest.socket.close();
  await host.until((c) => c.room.players.length === 1);
  const back = await connect(players[1]);
  back.send({ t: 'join', code });
  await host.until((c) => c.room.players.length === 2);

  // A second tab takes over from the first.
  const second = await connect(players[1]);
  await back.got('closed');
  assert.equal(back.messages.at(-1).reason, 4002);
  second.send({ t: 'join', code: 'nope' });
  await second.got('no-room');
  host.socket.close();
  second.socket.close();
});

test('visitors and removed members are turned away from live games', async () => {
  await assert.rejects(connect({ cookie: '' }), /401/);
  const gil = await signUp('Gil');
  const live = await connect(gil);
  await live.got('ready');
  await call(admin, 'POST', '/api/admin/access', { id: gil.id, blocked: true });
  await live.got('closed');
  assert.equal((await call(gil.cookie, 'GET', '/api/state')).status, 401);
});

test('connections that open at the same moment leave only one, and none after signing out', async () => {
  const kim = await signUp('Kim');
  const { liveBlobs } = aws;
  const { get } = liveBlobs;
  // Answer slowly, so that both look for an earlier connection before either is saved.
  liveBlobs.get = async (key) => {
    const found = await get.call(liveBlobs, key);
    if (key.startsWith('players/')) await new Promise((resolve) => setTimeout(resolve, 30));
    return found;
  };
  const clients = await Promise.all([connect(kim), connect(kim)]).finally(() => delete liveBlobs.get);
  await fetch(`${base}/auth/logout`, { method: 'POST', redirect: 'manual', headers: { Cookie: kim.cookie } });
  for (const client of clients) {
    client.send({ t: 'create' });
    await client.got('closed');
    assert.equal(client.room, null);
  }
});

test('a session that ended is noticed at the next message', async () => {
  const lou = await signUp('Lou');
  const live = await connect(lou);
  await live.got('ready');
  await update(aws.dataBlobs, 'db.json', (data) => {
    data.players[lou.id].blocked = true;
    return { save: data };
  });
  live.send({ t: 'create' });
  await live.got('closed');
  assert.equal(live.room, null);
});

test('visitors cannot cause a save', async () => {
  const { tag } = await aws.dataBlobs.get('db.json');
  await fetch(`${base}/auth/logout`, { method: 'POST', redirect: 'manual', headers: { Cookie: 'wordmates_session=made-up' } });
  await call('', 'GET', '/api/session');
  await call('', 'POST', '/api/decks', {});
  assert.equal((await aws.dataBlobs.get('db.json')).tag, tag);
});

test('a login that collides with another change does not use its Google code twice', async () => {
  const dataBlobs = new MemoryBlobs();
  let calls = 0;
  let nonce;
  const claims = () => ({ iss: 'accounts.google.com', aud: 'id', exp: Date.now(), nonce, sub: '1', email: ADMIN, email_verified: true });
  const fetch = async () => {
    calls++;
    await dataBlobs.put('db.json', {}); // someone else saves meanwhile
    return { ok: true, json: async () => ({ id_token: `.${Buffer.from(JSON.stringify(claims())).toString('base64url')}.` }) };
  };
  const app = createAwsApp({ dataBlobs, liveBlobs: new MemoryBlobs(), auth: { clientId: 'id', clientSecret: 's', publicUrl: 'https://app.example', adminEmails: [ADMIN], fetch } });
  const get = (rawPath, rawQueryString = '', cookies = []) => app.http({ rawPath, rawQueryString, cookies, headers: {}, requestContext: { http: { method: 'GET' } } });
  const begin = await get('/auth/google');
  const google = new URL(begin.headers.Location).searchParams;
  nonce = google.get('nonce');
  assert.equal(google.get('redirect_uri'), 'https://app.example/auth/google/callback');
  const done = await get('/auth/google/callback', `code=c&state=${google.get('state')}`, [begin.cookies[0].split(';')[0]]);
  assert.equal(done.headers.Location, '/');
  assert.match(done.cookies[0], /; Secure$/);
  assert.equal(calls, 1);
});

test('refusals and administrators’ changes are logged, without names or invitation codes', async () => {
  logged.length = 0;
  const headers = { 'X-Forwarded-For': '203.0.113.5' };
  await fetch(`${base}/api/state?secret=1`, { headers });
  const mia = await signUp('Mia');
  await call(mia.cookie, 'GET', '/api/admin');
  await call(admin, 'POST', '/api/admin/access', { id: mia.id, blocked: true });
  assert.deepEqual(logged[0], { event: 'refused', path: '/api/state', status: 401, player: undefined, from: '203.0.113.5' });
  assert.deepEqual(logged.slice(1).map((l) => [l.event, l.action ?? l.path]), [
    ['admin', 'POST /api/admin/invitations'],
    ['refused', '/api/admin'],
    ['admin', 'POST /api/admin/access'],
  ]);
  assert.ok(!/mia/i.test(JSON.stringify(logged)));
});

test('the pages on AWS and on a computer have the same content policy', () => {
  const onAws = readFileSync(new URL('../terraform/address.tf', import.meta.url), 'utf8').match(/content_security_policy = "(.+)"/)[1];
  assert.equal(onAws.replace('wss://*.cloudfront.net', 'ws: wss:'), CONTENT_POLICY);
});

test('the whole app answers only so many requests a minute', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const events = [];
  const app = createAwsApp({
    dataBlobs: new MemoryBlobs(),
    liveBlobs: new MemoryBlobs(),
    auth: { testLogin: true, publicUrl: 'http://localhost', adminEmails: [ADMIN] },
    requestsPerMinute: 20,
    log: (event) => events.push(event),
  });
  const visit = (rawPath = '/api/session') => app.http({ rawPath, headers: {}, requestContext: { http: { method: 'GET' } } });
  const statuses = async (n) => (await Promise.all(Array.from({ length: n }, () => visit()))).map((r) => r.statusCode);

  assert.deepEqual(await statuses(5), Array(5).fill(200));
  t.mock.timers.tick(30000);
  assert.equal((await statuses(18)).filter((s) => s === 200).length, 15);
  const refused = await visit();
  assert.equal(refused.statusCode, 429);
  assert.equal(refused.headers['Retry-After'], '30');
  assert.match(JSON.parse(refused.body).error, /Try again in 30 seconds/);
  // A page visit goes to the start page instead of showing raw data.
  const login = await visit('/auth/google');
  assert.deepEqual([login.statusCode, login.headers.Location], [303, '/']);
  assert.deepEqual(new Set(events), new Set(['limited']));

  // The first 5 are a minute old now, the other 15 are not.
  t.mock.timers.tick(30000);
  assert.equal((await statuses(8)).filter((s) => s === 200).length, 5);
});
