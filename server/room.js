// One live game room. The server runs the game; browsers only send taps and draw what they are told.
import { buildQuestion, pickDistinct, shuffle } from '../public/shared/quiz.js';

export const MAX_PLAYERS = 8;
export const MODES = ['race', 'team'];

const SAVED = ['code', 'players', 'hostId', 'mode', 'deckId', 'deck', 'phase', 'turn', 'version', 'deadline', 'limit', 'game'];

const DEFAULTS = {
  countdownMs: 3000,
  raceRounds: 10,
  questionMs: 15000,
  revealMs: 3500,
  teamPairs: 10,
  teamHearts: 5,
  teamMs: 150000,
};

export class Room {
  /**
   * @param store saved data (word lists and points)
   * @param send  (playerId, message) => void
   * @param ownTimer false when something else calls timeUp() at the deadline
   */
  constructor(code, { store, send, options = {}, ownTimer = true }) {
    this.code = code;
    this.store = store;
    this.send = send;
    this.ownTimer = ownTimer;
    this.options = { ...DEFAULTS, ...options };
    this.players = new Map();
    this.hostId = null;
    this.mode = 'race';
    this.deckId = store.decks[0]?.id ?? null;
    this.phase = 'lobby'; // lobby, countdown, question, reveal, team, finished
    this.timer = null;
    this.turn = 0; // goes up with every phase, so a late timer can be told apart
    this.version = 0; // goes up with every broadcast, so browsers can drop one that arrives late
    this.deadline = null;
    this.limit = null;
    this.game = null;
  }

  // People

  get connected() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  get playing() {
    return !['lobby', 'finished'].includes(this.phase);
  }

  join({ id, name, avatar }) {
    const known = this.players.get(id);
    if (!known && this.players.size >= MAX_PLAYERS) return false;
    this.players.set(id, { score: 0, correct: 0, solved: 0, earned: 0, ...known, id, name, avatar, connected: true });
    this.hostId ??= id;
    this.broadcast();
    return true;
  }

  /** Between games a leaver is removed; during a game their score is kept in case they come back. */
  leave(id) {
    const player = this.players.get(id);
    if (!player) return;
    player.connected = false;
    if (!this.playing) this.players.delete(id);
    if (this.game?.picks) this.game.picks.delete(id);
    if (this.hostId === id) this.hostId = this.connected[0]?.id ?? null;
    if (this.phase === 'question' && this.everyoneAnswered()) return this.reveal();
    this.broadcast();
  }

  close() {
    clearTimeout(this.timer);
  }

  // Host controls

  configure(id, { mode, deckId }) {
    if (id !== this.hostId || this.playing) return;
    if (MODES.includes(mode)) this.mode = mode;
    if (this.store.deck(deckId)) this.deckId = deckId;
    this.phase = 'lobby';
    this.broadcast();
  }

  start(id) {
    if (id !== this.hostId || this.playing) return;
    const deck = this.store.deck(this.deckId);
    if (!deck) return this.send(id, { t: 'error', message: 'Choose a word list first.' });
    if (this.connected.length < 2) {
      return this.send(id, { t: 'error', message: 'You need at least one more player.' });
    }
    // Copy the list, so editing or deleting it mid-game changes nothing here.
    this.deck = { ...deck, words: [...deck.words] };
    for (const p of [...this.players.values()]) if (!p.connected) this.players.delete(p.id);
    for (const p of this.players.values()) Object.assign(p, { score: 0, correct: 0, solved: 0, earned: 0 });
    this.game = null;
    this.enter('countdown', this.options.countdownMs);
  }

  /** Move to a phase, with an optional time limit, and tell everyone. */
  enter(phase, limit = null) {
    clearTimeout(this.timer);
    this.phase = phase;
    this.turn++;
    this.limit = limit;
    this.deadline = limit ? Date.now() + limit : null;
    if (limit && this.ownTimer) this.timer = setTimeout(() => this.timeUp(), limit);
    this.broadcast();
  }

  /** The current phase has reached its time limit. */
  timeUp() {
    if (this.phase === 'countdown') return this.mode === 'race' ? this.startRace() : this.startTeam();
    if (this.phase === 'question') return this.reveal();
    if (this.phase === 'reveal') return this.nextRound();
    if (this.phase === 'team') return this.finishTeam(false);
  }

  // Race: everyone gets the same question, and faster right answers score more.

  startRace() {
    const words = pickDistinct(this.deck.words, this.options.raceRounds);
    this.game = {
      round: 0,
      questions: words.map((w, i) => buildQuestion(w, this.deck.words, i % 2 ? 'word' : 'meaning')),
      answers: new Map(),
    };
    this.ask();
  }

  ask() {
    this.game.answers.clear();
    this.enter('question', this.options.questionMs);
  }

  everyoneAnswered() {
    return this.connected.length > 0 && this.connected.every((p) => this.game.answers.has(p.id));
  }

  answer(id, round, choice) {
    const player = this.players.get(id);
    if (!player || this.phase !== 'question' || round !== this.game.round || this.game.answers.has(id)) return;
    const question = this.game.questions[round];
    if (!question.options.includes(choice)) return;
    const correct = choice === question.solution;
    const left = Math.max(0, this.deadline - Date.now()) / this.limit;
    const gained = correct ? 500 + Math.round(500 * left) : 0;
    this.game.answers.set(id, { choice, correct, gained });
    player.score += gained;
    if (correct) player.correct++;
    if (this.everyoneAnswered()) this.reveal();
    else this.broadcast();
  }

  reveal() {
    this.enter('reveal', this.options.revealMs);
  }

  nextRound() {
    this.game.round++;
    if (this.game.round < this.game.questions.length) this.ask();
    else this.finishRace();
  }

  finishRace() {
    const best = Math.max(...[...this.players.values()].map((p) => p.score));
    for (const p of this.players.values()) {
      const won = best > 0 && p.score === best;
      if (won) this.store.addStat(p.id, 'raceWins');
      this.award(p, p.correct * 2 + (won ? 10 : 0));
    }
    this.enter('finished');
  }

  // Team: one shared board. One player picks a word and a different player has to pick its meaning.

  startTeam() {
    const words = pickDistinct(this.deck.words, this.options.teamPairs);
    const cards = (side) => shuffle(words.map((word, pair) => ({ text: word[side], pair })));
    this.game = {
      words,
      foreign: cards('foreign'),
      native: cards('native'),
      solved: new Set(),
      picks: new Map(), // playerId -> pair they are holding up
      hearts: this.options.teamHearts,
      last: null, // the latest attempt, shown to everyone
      attempts: 0,
      won: false,
    };
    this.enter('team', this.options.teamMs);
  }

  pickWord(id, index) {
    const card = this.game?.foreign?.[index];
    if (this.phase !== 'team' || !this.players.has(id) || !card || this.game.solved.has(card.pair)) return;
    if (this.game.picks.get(id) === card.pair) this.game.picks.delete(id);
    else this.game.picks.set(id, card.pair);
    this.broadcast();
  }

  pickMeaning(id, index) {
    const { game } = this;
    const card = game?.native?.[index];
    const player = this.players.get(id);
    if (this.phase !== 'team' || !player || !card || game.solved.has(card.pair)) return;

    // Someone left alone on the board may finish their own words.
    const alone = this.connected.length === 1;
    const picks = [...game.picks].filter(([other]) => alone || other !== id);
    if (!picks.length || (!alone && game.picks.get(id) === card.pair && !picks.some(([, p]) => p === card.pair))) {
      const message = game.picks.has(id)
        ? 'A teammate has to find the meaning of your word.'
        : 'Wait for a teammate to pick a word, or pick one yourself.';
      return this.send(id, { t: 'error', message });
    }

    const match = picks.find(([, pair]) => pair === card.pair);
    game.attempts++;
    if (match) {
      const [partnerId] = match;
      game.solved.add(card.pair);
      for (const [holder, pair] of game.picks) if (pair === card.pair) game.picks.delete(holder);
      player.solved++;
      if (partnerId !== id) this.players.get(partnerId).solved++;
      game.last = { n: game.attempts, correct: true, by: [partnerId, id], ...game.words[card.pair] };
      if (game.solved.size === game.words.length) return this.finishTeam(true);
    } else {
      game.hearts--;
      game.last = { n: game.attempts, correct: false, by: [id], native: card.text };
      if (game.hearts === 0) return this.finishTeam(false);
    }
    this.broadcast();
  }

  finishTeam(won) {
    this.game.won = won;
    this.game.picks.clear();
    // Everyone on the team earns the same.
    const points = this.game.solved.size * 2 + (won ? 10 + this.game.hearts * 2 : 0);
    for (const p of this.players.values()) {
      if (won) this.store.addStat(p.id, 'teamWins');
      this.award(p, points);
    }
    this.enter('finished');
  }

  award(player, points) {
    player.earned = points;
    if (points) this.store.addPoints(player.id, 'live', points);
  }

  // What each player sees

  broadcast() {
    this.version++;
    for (const p of this.connected) this.send(p.id, { t: 'room', room: this.view(p.id) });
  }

  view(playerId) {
    const deck = this.playing || this.phase === 'finished' ? this.deck : this.store.deck(this.deckId);
    const answers = this.game?.answers;
    return {
      code: this.code,
      version: this.version,
      you: playerId,
      hostId: this.hostId,
      mode: this.mode,
      phase: this.phase,
      deck: deck && { id: deck.id, title: deck.title, foreignLang: deck.foreignLang, nativeLang: deck.nativeLang },
      limit: this.limit,
      // Time left rather than a clock time, because players' clocks differ.
      remaining: this.deadline && Math.max(0, this.deadline - Date.now()),
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        score: p.score,
        solved: p.solved,
        earned: p.earned,
        answered: this.phase === 'question' && answers.has(p.id),
      })),
      race: answers ? this.raceView(playerId) : null,
      team: this.game?.picks ? this.teamView() : null,
    };
  }

  raceView(playerId) {
    const { round, questions, answers } = this.game;
    const question = questions[round];
    if (!question) return null;
    const mine = answers.get(playerId);
    const revealed = this.phase === 'reveal';
    return {
      round,
      rounds: questions.length,
      type: question.type,
      prompt: question.prompt,
      options: question.options,
      choice: mine?.choice ?? null,
      ...(revealed && {
        solution: question.solution,
        foreign: question.foreign,
        correct: Boolean(mine?.correct),
        gained: mine?.gained ?? 0,
      }),
    };
  }

  teamView() {
    const { foreign, native, solved, picks, hearts, last, won, words } = this.game;
    const card = ({ text, pair }) => ({ text, solved: solved.has(pair) });
    return {
      foreign: foreign.map((c) => ({
        ...card(c),
        pickedBy: [...picks].filter(([, pair]) => pair === c.pair).map(([id]) => id),
      })),
      native: native.map(card),
      hearts,
      maxHearts: this.options.teamHearts,
      solved: solved.size,
      total: words.length,
      last,
      won,
    };
  }

  // Saving a room between messages, for servers that don't keep running

  save() {
    const saved = Object.fromEntries(SAVED.map((key) => [key, this[key]]));
    return JSON.stringify(saved, (_, v) => (v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : v));
  }

  static load(json, context) {
    const saved = JSON.parse(json, (_, v) => (v?.$map ? new Map(v.$map) : v?.$set ? new Set(v.$set) : v));
    return Object.assign(new Room(saved.code, context), saved);
  }
}
