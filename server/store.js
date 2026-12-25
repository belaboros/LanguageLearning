// All saved data lives in one JSON file. Everything else in the server goes through this class,
// so a hosted version can swap the file for a database without touching the games.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { starterDecks } from './starter-decks.js';

const SAVE_DELAY_MS = 200;
const KEEP_DAILIES = 30;
const INVITATION_DAYS = 14;
export const PRACTICE_CAP = 50;

const sha256 = (text) => createHash('sha256').update(text).digest('base64url');
const newId = (bytes = 8) => randomBytes(bytes).toString('hex');

/** Local calendar date as YYYY-MM-DD. */
export function dateKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shiftDate(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + days));
}

/** The Monday of the week that a date falls in. */
export function weekStart(key) {
  const [y, m, d] = key.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  return shiftDate(key, -((weekday + 6) % 7));
}

export class Store {
  /**
   * @param {string|null} file where to save; null keeps everything in memory
   * @param options.data what was saved before, when it isn't in a file
   */
  constructor(file, { today = () => dateKey(), data = null } = {}) {
    this.file = file;
    this.today = today;
    this.timer = null;
    this.dirty = false;
    this.data = {
      players: {},
      decks: [],
      dailies: {},
      points: {},
      sessions: {},
      invitations: {},
      ...(file && existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))),
      ...data,
    };
    const now = Date.now();
    for (const [key, s] of Object.entries(this.data.sessions)) if (s.expires < now) delete this.data.sessions[key];
    // Older saves hold the invitation codes themselves.
    this.data.invitations = Object.fromEntries(
      Object.values(this.data.invitations).map(({ code, ...i }) => {
        const id = code ? sha256(code) : i.id;
        return [id, { ...i, id }];
      }),
    );
    // Starter lists have no owner. Take them from the code, so older saves get the current ones.
    this.data.decks = [...structuredClone(starterDecks), ...this.data.decks.filter((d) => d.ownerId)];
  }

  changed() {
    this.dirty = true;
    if (this.file) this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** Write to a temporary file first, so a crash never leaves a half-written save. */
  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    mkdirSync(dirname(this.file), { recursive: true });
    // The file holds email addresses, so only this user may read it.
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  // Players

  /** A new player has no name yet; they choose one on their first visit. */
  createPlayer({ email, sub, suggestedName }) {
    const player = {
      id: newId(),
      email,
      sub, // Google's permanent id for the account
      suggestedName,
      name: null,
      avatar: null,
      joined: this.today(),
      course: null,
      streak: 0,
      lastDaily: null,
      stats: { dailies: 0, perfectDailies: 0, bestStreak: 0, raceWins: 0, teamWins: 0, practiceCorrect: 0 },
    };
    this.data.players[player.id] = player;
    this.changed();
    return player;
  }

  /**
   * Players from before there were logins only had a secret in their browser. If this new
   * account comes with such a secret, it takes over that player with all points and lists.
   */
  claimOldPlayer(account, token) {
    const old = token && Object.values(this.data.players).find((p) => p.token === token && !p.email);
    if (!old || account.name) return null;
    const { email, sub, joined } = account;
    Object.assign(old, { email, sub, joined });
    delete old.token;
    delete this.data.players[account.id];
    for (const session of Object.values(this.data.sessions)) if (session.playerId === account.id) session.playerId = old.id;
    for (const invitation of Object.values(this.data.invitations)) if (invitation.usedBy === account.id) invitation.usedBy = old.id;
    this.changed();
    return old;
  }

  // Sessions and invitations

  session(key) {
    return Object.hasOwn(this.data.sessions, key) ? this.data.sessions[key] : null;
  }

  saveSession(key, session) {
    this.data.sessions[key] = session;
    this.changed();
  }

  deleteSession(key) {
    // Anyone can send a made-up session. That must not cause a save.
    if (!this.session(key)) return;
    delete this.data.sessions[key];
    this.changed();
  }

  deleteSessionsOf(playerId) {
    for (const [key, s] of Object.entries(this.data.sessions)) if (s.playerId === playerId) delete this.data.sessions[key];
    this.changed();
  }

  invitation(code) {
    return this.invitationById(sha256(String(code)));
  }

  invitationById(id) {
    return Object.hasOwn(this.data.invitations, id) ? this.data.invitations[id] : null;
  }

  /**
   * Only a hash of the code is saved, so nobody can join with a copy of the save file.
   * @param mode how people sign in where it was made, because it is valid only there
   * @returns the invitation with its code, which can't be shown again later
   */
  createInvitation({ note, email, invitedBy, mode }) {
    const code = newId(16);
    const id = sha256(code);
    const expires = Date.now() + INVITATION_DAYS * 86400000;
    this.data.invitations[id] = { id, note, email, invitedBy, mode, created: this.today(), expires, usedBy: null };
    this.changed();
    return { ...this.data.invitations[id], code };
  }

  updateInvitation(invitation, changes) {
    Object.assign(invitation, changes);
    this.changed();
  }

  deleteInvitation(id) {
    delete this.data.invitations[id];
    this.changed();
  }

  updatePlayer(player, changes) {
    Object.assign(player, changes);
    this.changed();
  }

  addStat(playerId, stat, amount = 1) {
    this.data.players[playerId].stats[stat] += amount;
    this.changed();
  }

  /** A streak is still alive if the last daily was today or yesterday. */
  currentStreak(player) {
    const today = this.today();
    return player.lastDaily === today || player.lastDaily === shiftDate(today, -1) ? player.streak : 0;
  }

  recordDaily(player, perfect) {
    const today = this.today();
    if (player.lastDaily !== today) {
      player.streak = this.currentStreak(player) + 1;
      player.lastDaily = today;
    }
    player.stats.dailies++;
    if (perfect) player.stats.perfectDailies++;
    player.stats.bestStreak = Math.max(player.stats.bestStreak, player.streak);
    this.changed();
  }

  // Points, kept per day and per source: points[date][playerId] = { daily, live, practice }

  addPoints(playerId, source, amount) {
    const day = (this.data.points[this.today()] ??= {});
    const entry = (day[playerId] ??= { daily: 0, live: 0, practice: 0 });
    // Practice is marked in the browser, so a daily cap keeps the leaderboard fair.
    const added = source === 'practice' ? Math.min(amount, PRACTICE_CAP - entry.practice) : amount;
    entry[source] += added;
    this.changed();
    return added;
  }

  pointsByPlayer(since = '') {
    const totals = {};
    for (const [date, day] of Object.entries(this.data.points)) {
      if (date < since) continue;
      for (const [id, entry] of Object.entries(day)) {
        totals[id] = (totals[id] ?? 0) + entry.daily + entry.live + entry.practice;
      }
    }
    return totals;
  }

  leaderboard(since) {
    const totals = this.pointsByPlayer(since);
    return Object.values(this.data.players)
      .map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        points: totals[p.id] ?? 0,
        streak: this.currentStreak(p),
      }))
      .filter((row) => row.points > 0)
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  }

  // Word lists. A "course" is a language pair such as "de|en", covering every list for that pair.

  get decks() {
    return this.data.decks;
  }

  deck(id) {
    return this.decks.find((d) => d.id === id) ?? null;
  }

  saveDeck(existing, fields) {
    const deck = existing ?? { id: newId(), addedOn: this.today() };
    Object.assign(deck, fields);
    if (!existing) this.decks.push(deck);
    this.changed();
    return deck;
  }

  deleteDeck(id) {
    this.data.decks = this.decks.filter((d) => d.id !== id);
    this.changed();
  }

  courses() {
    return [...new Set(this.decks.map(courseOf))];
  }

  /** All words for a language pair, or only those from lists added since a date. */
  courseWords(course, since = '') {
    return this.decks
      .filter((d) => courseOf(d) === course && (d.addedOn ?? '') >= since)
      .flatMap((d) => d.words);
  }

  // Daily challenges, stored under "date|course"

  daily(course) {
    return this.data.dailies[`${this.today()}|${course}`] ?? null;
  }

  saveDaily(course, daily) {
    this.data.dailies[`${this.today()}|${course}`] = daily;
    const oldest = shiftDate(this.today(), -KEEP_DAILIES);
    for (const key of Object.keys(this.data.dailies)) {
      if (key < oldest) delete this.data.dailies[key];
    }
    this.changed();
    return daily;
  }
}

export const courseOf = (deck) => `${deck.foreignLang}|${deck.nativeLang}`;
