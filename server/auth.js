// Signing in: Google (or a test login for development), sessions, and who is allowed to register.
import { createHash, randomBytes } from 'node:crypto';

const SESSION_COOKIE = 'wordmates_session';
const LOGIN_COOKIE = 'wordmates_login';
const SESSION_DAYS = 90;
const ADMIN_SESSION_DAYS = 7;
const LOGIN_MINUTES = 10;
const GOOGLE = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
};

const randomText = () => randomBytes(32).toString('base64url');
const sha256 = (text) => createHash('sha256').update(text).digest('base64url');
export const cleanEmail = (email) => String(email ?? '').trim().toLowerCase();

export function readCookies(req) {
  const cookies = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) cookies[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return cookies;
}

/** Reads the claims of an ID token. Only for tokens that came straight from Google over HTTPS. */
function readIdToken(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

export class LoginError extends Error {
  /** @param reason shown by the login screen: 'not-invited', 'invite-used', 'blocked', 'other-admin' or 'failed' */
  constructor(reason, detail) {
    super(detail ?? reason);
    this.reason = reason;
  }
}

export class Auth {
  /**
   * @param config.testLogin    sign in by typing any email address, for development only
   * @param config.clientId     Google OAuth client
   * @param config.clientSecret
   * @param config.publicUrl    the address people use, registered with Google
   * @param config.adminEmails
   * @param config.fetch        replaced in tests
   */
  constructor(store, { testLogin = false, clientId, clientSecret, publicUrl, adminEmails = [], fetch = globalThis.fetch }) {
    this.store = store;
    this.mode = testLogin ? 'test' : 'google';
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.publicUrl = publicUrl;
    this.adminEmails = new Set(adminEmails.map(cleanEmail).filter(Boolean));
    this.fetch = fetch;
  }

  isAdmin(player) {
    return this.adminEmails.has(player.email);
  }

  cookie(name, value, maxAge, path = '/') {
    const secure = this.publicUrl.startsWith('https:') ? '; Secure' : '';
    return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
  }

  // Sessions. Only a hash is saved, so a leaked save file can't be used to sign in.

  startSession(player) {
    const secret = randomText();
    const days = this.isAdmin(player) ? ADMIN_SESSION_DAYS : SESSION_DAYS;
    const started = Date.now();
    this.store.saveSession(sha256(secret), { playerId: player.id, mode: this.mode, started, expires: started + days * 86400000 });
    return this.cookie(SESSION_COOKIE, secret, days * 86400);
  }

  /** The name under which the browser's session is saved, or null if it sent none. */
  sessionKey(req) {
    const secret = readCookies(req)[SESSION_COOKIE];
    return secret ? sha256(secret) : null;
  }

  playerFrom(req) {
    return this.playerOf(this.sessionKey(req));
  }

  /** The signed-in player, or null. Test logins stop working as soon as Google login is on. */
  playerOf(sessionKey) {
    const session = sessionKey && this.store.session(sessionKey);
    if (!session || session.mode !== this.mode || session.expires < Date.now()) return null;
    const player = this.store.data.players[session.playerId];
    if (!player || player.blocked) return null;
    // Also for sessions from before this rule, and for members who became administrators.
    const started = session.started ?? session.expires - SESSION_DAYS * 86400000;
    if (this.isAdmin(player) && started + ADMIN_SESSION_DAYS * 86400000 < Date.now()) return null;
    return player;
  }

  endSession(req) {
    const key = this.sessionKey(req);
    if (key) this.store.deleteSession(key);
    return this.cookie(SESSION_COOKIE, '', 0);
  }

  // Google login (OpenID Connect, authorization code flow with PKCE)

  /** Step 1: where to send the browser, and a short-lived cookie that ties the answer to it. */
  beginGoogle(invite) {
    const login = { state: randomText(), nonce: randomText(), verifier: randomText(), invite };
    const url = new URL(GOOGLE.authorize);
    url.search = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: login.state,
      nonce: login.nonce,
      code_challenge: sha256(login.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    const value = Buffer.from(JSON.stringify(login)).toString('base64url');
    return { location: url.href, cookie: this.cookie(LOGIN_COOKIE, value, LOGIN_MINUTES * 60, '/auth') };
  }

  get redirectUri() {
    return `${this.publicUrl}/auth/google/callback`;
  }

  get clearLogin() {
    return this.cookie(LOGIN_COOKIE, '', 0, '/auth');
  }

  /** Step 2: Google sent the browser back. Check the answer and return the player. */
  async finishGoogle(req, query) {
    let login;
    try {
      login = JSON.parse(Buffer.from(readCookies(req)[LOGIN_COOKIE] ?? '', 'base64url').toString());
    } catch {
      throw new LoginError('failed', 'login cookie missing or expired');
    }
    if (!login.state || query.get('state') !== login.state) throw new LoginError('failed', 'state does not match');
    if (!query.get('code')) throw new LoginError('failed', `Google answered: ${query.get('error')}`);

    const response = await this.fetch(GOOGLE.token, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: query.get('code'),
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
        code_verifier: login.verifier,
      }),
    });
    const answer = await response.json();
    if (!response.ok) throw new LoginError('failed', `Google refused the login: ${answer.error}`);

    const claims = readIdToken(answer.id_token);
    const valid =
      GOOGLE.issuers.includes(claims.iss) &&
      claims.aud === this.clientId &&
      claims.exp * 1000 > Date.now() &&
      claims.nonce === login.nonce &&
      claims.sub &&
      claims.email &&
      claims.email_verified === true;
    if (!valid) throw new LoginError('failed', 'the ID token is not valid');
    return this.admit({ sub: claims.sub, email: claims.email, name: claims.given_name ?? claims.name }, login.invite);
  }

  /** Development only: trust whatever address was typed. */
  testLogin(email, invite) {
    const clean = cleanEmail(email);
    if (this.mode !== 'test' || !/^\S+@\S+$/.test(clean)) throw new LoginError('failed', 'not a test login');
    return this.admit({ sub: null, email: clean, name: '' }, invite);
  }

  /** Find the player for a proven identity, or register them if they may join. */
  admit({ sub, email, name }, inviteCode) {
    const { store } = this;
    const address = cleanEmail(email);
    const players = Object.values(store.data.players);
    // If an administrator's address ever gets a new owner, they must not become administrator.
    if (sub && this.adminEmails.has(address) && players.some((p) => p.email === address && p.sub && p.sub !== sub)) {
      throw new LoginError('other-admin');
    }
    // Google's id is permanent, while an address can change hands. Match the address only for
    // players who have never used Google here.
    const known =
      (sub && players.find((p) => p.sub === sub)) ||
      players.find((p) => p.email === address && (!sub || !p.sub));
    if (known) {
      if (known.blocked && !this.adminEmails.has(address)) throw new LoginError('blocked');
      store.updatePlayer(known, { email: address, blocked: false, ...(sub && { sub }) });
      return known;
    }

    const invitation = this.adminEmails.has(address) ? null : this.findInvitation(inviteCode, address);
    const player = store.createPlayer({ email: address, sub, suggestedName: String(name ?? '').slice(0, 20) });
    if (invitation) store.updateInvitation(invitation, { usedBy: player.id });
    return player;
  }

  findInvitation(code, email) {
    const byCode = this.store.invitation(code);
    if (byCode && this.usable(byCode) && (!byCode.email || byCode.email === email)) return byCode;
    // Someone invited by address doesn't need the link.
    const byEmail = Object.values(this.store.data.invitations).find((i) => i.email === email && this.usable(i));
    if (byEmail) return byEmail;
    if (byCode?.email && this.usable(byCode)) throw new LoginError('other-account');
    throw new LoginError(byCode ? 'invite-used' : 'not-invited');
  }

  usable(invitation) {
    const { usedBy, expires, mode } = invitation;
    // One made with the test login, where anyone can be administrator, must not work with Google.
    return !usedBy && expires > Date.now() && (!mode || mode === this.mode);
  }
}
