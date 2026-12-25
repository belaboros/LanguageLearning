import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { Store } from '../server/store.js';

// A pretend Google: `google` is the account that signs in next, `sent` is what the server asked for.
const ADMIN = 'admin@example.com';
const store = new Store(null);
let google, sent, app, base;

async function fakeGoogle(_url, { body }) {
  sent = body;
  const claims = { iss: 'https://accounts.google.com', aud: 'client', exp: Date.now() / 1000 + 60, email_verified: true, ...google };
  return Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` });
}

before(async () => {
  const auth = { clientId: 'client', clientSecret: 'secret', publicUrl: 'https://words.example', adminEmails: [' Admin@Example.com '], fetch: fakeGoogle };
  app = createApp(store, { auth });
  app.server.listen(0);
  await once(app.server, 'listening');
  base = `http://localhost:${app.server.address().port}`;
});
after(() => app.close());

const visit = (path, cookie = '', options = {}) => fetch(base + path, { redirect: 'manual', ...options, headers: { Cookie: cookie, ...options.headers } });
const cookieFrom = (res, name) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

/** Go through the whole Google login. `tamper` changes the answer that comes back. */
async function signIn(account, { invite = '', tamper = {} } = {}) {
  const start = await visit(`/auth/google?invite=${invite}`);
  const asked = new URL(start.headers.get('location')).searchParams;
  google = { sub: account.email, nonce: asked.get('nonce'), ...account };
  const query = new URLSearchParams({ code: 'code', state: tamper.state ?? asked.get('state') });
  const loginCookie = tamper.noCookie ? '' : cookieFrom(start, 'wordmates_login').split(';')[0];
  const end = await visit(`/auth/google/callback?${query}`, loginCookie);
  const session = cookieFrom(end, 'wordmates_session');
  return { asked, location: end.headers.get('location'), session, cookie: session?.split(';')[0] ?? '' };
}
const json = async (cookie, method, path, body, headers) => {
  const res = await visit(path, cookie, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const invite = async (admin, body) => (await json(admin.cookie, 'POST', '/api/admin/invitations', body)).body.code;
const failsWith = async (reason, ...args) => {
  const result = await signIn(...args);
  assert.equal(result.location, `/#/login/${reason}`);
  assert.equal(result.cookie, '');
};

test('Google login uses state, nonce and PKCE, and sets a protected cookie', async () => {
  const { asked, session, location } = await signIn({ email: ADMIN });
  assert.equal(location, '/');
  assert.match(session, /HttpOnly; SameSite=Lax; Secure/);
  assert.equal(asked.get('redirect_uri'), 'https://words.example/auth/google/callback');
  assert.equal(createHash('sha256').update(sent.get('code_verifier')).digest('base64url'), asked.get('code_challenge'));
  // The saved data can't be used to sign in.
  assert.ok(!JSON.stringify(store.data).includes(session.split(/[=;]/)[1]));
});

test('a login that was tampered with is refused', async (t) => {
  t.mock.method(console, 'error', () => {});
  await failsWith('failed', { email: ADMIN }, { tamper: { state: 'wrong' } });
  await failsWith('failed', { email: ADMIN }, { tamper: { noCookie: true } });
  await failsWith('failed', { email: ADMIN, nonce: 'wrong' });
  await failsWith('failed', { email: ADMIN, aud: 'another-app' });
  await failsWith('failed', { email: ADMIN, iss: 'https://evil.example' });
  await failsWith('failed', { email: ADMIN, exp: 1 });
  await failsWith('failed', { email: ADMIN, email_verified: false });
});

test('registration needs an invitation, which works once', async () => {
  const admin = await signIn({ email: ADMIN });
  await json(admin.cookie, 'PATCH', '/api/me', { name: 'Admin', avatar: '🦊' });
  await failsWith('not-invited', { email: 'ann@example.com' });
  const code = await invite(admin, { note: 'Ann' });
  assert.deepEqual((await json('', 'GET', `/api/session?invite=${code}`)).body.invitation, { note: 'Ann', invitedBy: 'Admin', usable: true });
  assert.equal((await signIn({ email: 'ann@example.com' }, { invite: code })).location, '/');
  assert.equal((await signIn({ email: 'ann@example.com' })).location, '/'); // later logins need no link
  await failsWith('invite-used', { email: 'bob@example.com' }, { invite: code });
});

test('an invitation for one address works only for it, with or without the link', async () => {
  const admin = await signIn({ email: ADMIN });
  const code = await invite(admin, { note: 'Cat', email: 'Cat@Example.com' });
  await failsWith('other-account', { email: 'dan@example.com' }, { invite: code });
  assert.equal((await signIn({ email: 'cat@example.com' })).location, '/');
});

test('expired and cancelled invitations do not work', async () => {
  const admin = await signIn({ email: ADMIN });
  const old = await invite(admin, { note: 'Eve' });
  assert.ok(!JSON.stringify(store.data).includes(old)); // a copy of the saved data can't be used to join
  store.invitation(old).expires = 1;
  await failsWith('invite-used', { email: 'eve@example.com' }, { invite: old });
  const cancelled = await invite(admin, { note: 'Eve' });
  const { id } = (await json(admin.cookie, 'GET', '/api/admin')).body.invitations[0];
  assert.equal((await json(admin.cookie, 'DELETE', `/api/admin/invitations?id=${id}`)).status, 200);
  await failsWith('not-invited', { email: 'eve@example.com' }, { invite: cancelled });
});

test('only administrators can invite or manage members', async () => {
  const admin = await signIn({ email: ADMIN });
  const member = await signIn({ email: 'fay@example.com' }, { invite: await invite(admin, { note: 'Fay' }) });
  await json(member.cookie, 'PATCH', '/api/me', { name: 'Fay', avatar: '🐸' });
  for (const [method, path] of [['GET', '/api/admin'], ['POST', '/api/admin/invitations'], ['DELETE', '/api/admin/invitations'], ['POST', '/api/admin/access']]) {
    const body = method === 'GET' ? undefined : { note: 'x' };
    assert.equal((await json(member.cookie, method, path, body)).status, 403, `${method} ${path}`);
    assert.equal((await json('', method, path, body)).status, 401);
  }
  assert.equal((await json(member.cookie, 'GET', '/api/session')).body.me.admin, false);
});

test('removing access ends sessions and live play, and blocks new logins', async () => {
  const admin = await signIn({ email: ADMIN });
  const gil = await signIn({ email: 'gil@example.com' }, { invite: await invite(admin, { note: 'Gil' }) });
  const { id } = (await json(gil.cookie, 'PATCH', '/api/me', { name: 'Gil', avatar: '🐸' })).body;
  const socket = new WebSocket(`${base.replace('http', 'ws')}/live`, { headers: { Cookie: gil.cookie } });
  await once(socket, 'message');
  const closed = once(socket, 'close');
  await json(admin.cookie, 'POST', '/api/admin/access', { id, blocked: true });
  assert.equal((await closed)[0], 4001);
  assert.equal((await json(gil.cookie, 'GET', '/api/state')).status, 401);
  await failsWith('blocked', { email: 'gil@example.com' });
  await json(admin.cookie, 'POST', '/api/admin/access', { id, blocked: false });
  assert.equal((await signIn({ email: 'gil@example.com' })).location, '/');
  const adminId = (await json(admin.cookie, 'GET', '/api/session')).body.me.id;
  assert.equal((await json(admin.cookie, 'POST', '/api/admin/access', { id: adminId, blocked: true })).status, 403);
});

test('an address that moved to a different Google account does not open the old player', async () => {
  const admin = await signIn({ email: ADMIN });
  await signIn({ email: 'hal@example.com', sub: 'first' }, { invite: await invite(admin, { note: 'Hal' }) });
  await failsWith('not-invited', { email: 'hal@example.com', sub: 'second' });
  assert.equal((await signIn({ email: 'renamed@example.com', sub: 'first' })).location, '/');
});

test('an administrator address that moved to a different Google account is refused', async () => {
  await signIn({ email: ADMIN });
  await failsWith('other-admin', { email: ADMIN, sub: 'thief' });
});

test('invitations made with the test login do not work with Google', async () => {
  const { code } = store.createInvitation({ note: 'x', email: null, invitedBy: null, mode: 'test' });
  await failsWith('invite-used', { email: 'lan@example.com' }, { invite: code });
});

test('invitations from older saves still work, and are no longer saved in readable form', () => {
  const old = { code: 'abc', note: 'Old', email: null, invitedBy: null, created: '2026-12-01', expires: Date.now() + 1000, usedBy: null };
  const upgraded = new Store(null, { data: { invitations: { abc: old } } });
  assert.equal(upgraded.invitation('abc').note, 'Old');
  assert.ok(!JSON.stringify(upgraded.data).includes('abc'));
  assert.equal(new Store(null, { data: upgraded.data }).invitation('abc').note, 'Old');
});

test('administrators have to sign in again after a week, members after 90 days', async (t) => {
  const admin = await signIn({ email: ADMIN });
  const member = await signIn({ email: 'jo@example.com' }, { invite: await invite(admin, { note: 'Jo' }) });
  await json(member.cookie, 'PATCH', '/api/me', { name: 'Jo', avatar: '🐸' });
  const statuses = async () => [(await json(admin.cookie, 'GET', '/api/admin')).status, (await json(member.cookie, 'GET', '/api/state')).status];
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 86400000);
  assert.deepEqual(await statuses(), [200, 200]);
  Date.now.mock.mockImplementation(() => now + 8 * 86400000);
  assert.deepEqual(await statuses(), [401, 200]);
  Date.now.mock.mockImplementation(() => now + 91 * 86400000);
  assert.deepEqual(await statuses(), [401, 401]);
});

test('signing out on all devices ends every session of that player only', async () => {
  const admin = await signIn({ email: ADMIN });
  const phone = await signIn({ email: 'kim@example.com' }, { invite: await invite(admin, { note: 'Kim' }) });
  const laptop = await signIn({ email: 'kim@example.com' });
  await visit('/auth/logout-everywhere', phone.cookie, { method: 'POST' });
  const signedIn = async (p) => Boolean((await json(p.cookie, 'GET', '/api/session')).body.me);
  assert.deepEqual(await Promise.all([phone, laptop, admin].map(signedIn)), [false, false, true]);
});

test('other websites cannot act for a signed-in player', async () => {
  const admin = await signIn({ email: ADMIN });
  const evil = { Origin: 'https://evil.example' };
  assert.equal((await json(admin.cookie, 'POST', '/api/admin/invitations', { note: 'x' }, evil)).status, 403);
  const socket = new WebSocket(`${base.replace('http', 'ws')}/live`, { headers: { Cookie: admin.cookie, ...evil } });
  assert.equal((await once(socket, 'close'))[0], 4001);
});

test('signing out ends the session, and a test login is not available', async () => {
  const admin = await signIn({ email: ADMIN });
  await visit('/auth/logout', admin.cookie, { method: 'POST' });
  assert.equal((await json(admin.cookie, 'GET', '/api/state')).status, 401);
  assert.equal((await visit('/auth/test', '', { method: 'POST', body: new URLSearchParams({ email: ADMIN }) })).status, 404);
});

test('a player from before logins existed keeps points and lists', async () => {
  store.data.players.old = { ...structuredClone(Object.values(store.data.players)[0]), id: 'old', token: 'old-secret', name: 'Ida', email: undefined, sub: undefined };
  store.addPoints('old', 'live', 42);
  const admin = await signIn({ email: ADMIN });
  const { cookie } = await signIn({ email: 'ida@example.com' }, { invite: await invite(admin, { note: 'Ida' }) });
  assert.equal((await json(cookie, 'GET', '/api/state')).status, 403); // no name yet
  assert.equal((await json(cookie, 'POST', '/api/claim', { token: 'wrong' })).body.claimed, false);
  assert.equal((await json(cookie, 'POST', '/api/claim', { token: 'old-secret' })).body.claimed, true);
  const { me } = (await json(cookie, 'GET', '/api/state')).body;
  assert.deepEqual([me.name, me.points, me.email], ['Ida', 42, 'ida@example.com']);
  assert.equal((await json(admin.cookie, 'POST', '/api/claim', { token: 'old-secret' })).body.claimed, false);
});
