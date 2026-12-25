// Live games without a server that keeps running. Every message loads its room, lets the game
// react, saves the room and sends the results. server/room.js holds the rules, as it does locally.
import { sameOrigin } from '../server/origin.js';
import { randomCode } from '../server/lobby.js';
import { Room } from '../server/room.js';
import { Conflict, update } from './blobs.js';

const SIGNED_OUT = 4001;
const OPENED_ELSEWHERE = 4002;
// How often a sleeping timer checks whether everyone answered early.
const TIMER_CHECK_MS = 2000;

const connectionKey = (id) => `connections/${id}.json`;
const playerKey = (id) => `players/${id}.json`;
const roomKey = (code) => `rooms/${code}.json`;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Live {
  /**
   * @param blobs      connections and rooms, which may be deleted after a day
   * @param db         players, word lists and points, see app.js
   * @param sockets    { send(connection, message) => false if it's gone, close(connection) }
   * @param startTimer ({ code, turn, deadline }) => calls runTimer with it, outside this request
   */
  constructor({ blobs, db, sockets, startTimer, roomOptions }) {
    Object.assign(this, { blobs, db, sockets, startTimer, roomOptions });
  }

  // Connections

  /** @returns false to refuse a visitor who isn't signed in */
  async connect(connection, req) {
    const { store, auth } = await this.db.read();
    const player = sameOrigin(req, auth.publicUrl) ? auth.playerFrom(req) : null;
    if (!player?.name) return false;
    const { id, name, avatar } = player;
    await this.blobs.put(connectionKey(connection), { player: { id, name, avatar }, login: auth.sessionKey(req), room: null });
    // Two connections can open at the same moment. Each must end the one it replaces.
    const previous = await update(this.blobs, playerKey(id), (saved) => ({ save: { connection }, result: saved?.connection }));
    if (previous) await this.end(previous, OPENED_ELSEWHERE);
    return true;
  }

  /** The connection is gone. */
  async disconnected(connection) {
    const session = (await this.blobs.get(connectionKey(connection)))?.value;
    if (!session) return;
    await this.blobs.delete(connectionKey(connection));
    await this.leaveRoom(connection, session);
  }

  async end(connection, reason) {
    await this.disconnected(connection);
    if (await this.sockets.send(connection, { t: 'closed', reason })) await this.sockets.close(connection);
  }

  /** End a player's live connection, after signing out or losing access. */
  async disconnectPlayer(playerId) {
    const current = await this.blobs.get(playerKey(playerId));
    if (current) await this.end(current.value.connection, SIGNED_OUT);
  }

  async message(connection, raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object' || message.t === 'ping') return;
    const [saved, { store, auth }] = await Promise.all([this.blobs.get(connectionKey(connection)), this.db.read()]);
    const session = saved?.value;
    // Checked every time, because they may have signed out or lost access since they connected.
    if (!session || auth.playerOf(session.login)?.id !== session.player.id) return this.end(connection, SIGNED_OUT);
    const { id } = session.player;

    if (message.t === 'hello') return this.sockets.send(connection, { t: 'ready' });
    if (message.t === 'create') return this.createRoom(connection, session, message.deckId, store);
    if (message.t === 'join') return this.joinRoom(connection, session, String(message.code).toUpperCase(), store);
    if (message.t === 'leave') {
      await this.blobs.put(connectionKey(connection), { ...session, room: null });
      return this.leaveRoom(connection, session);
    }

    const actions = {
      settings: (room) => room.configure(id, message),
      start: (room) => room.start(id),
      answer: (room) => room.answer(id, message.round, message.choice),
      word: (room) => room.pickWord(id, message.index),
      meaning: (room) => room.pickMeaning(id, message.index),
    };
    if (session.room && Object.hasOwn(actions, message.t)) await this.inRoom(session.room, actions[message.t], { store });
  }

  // Rooms

  async createRoom(connection, session, deckId, store) {
    for (;;) {
      const room = new Room(randomCode(), { store, send() {}, ownTimer: false });
      if (store.deck(deckId)) room.deckId = deckId;
      try {
        await this.blobs.put(roomKey(room.code), { turn: room.turn, room: room.save(), connections: {} }, { ifTag: null });
      } catch (error) {
        if (error instanceof Conflict) continue; // that code is taken
        throw error;
      }
      return this.joinRoom(connection, session, room.code, store);
    }
  }

  async joinRoom(connection, session, code, store) {
    if (!/^[A-Z0-9]{4}$/.test(code)) code = '-';
    if (session.room !== code) await this.leaveRoom(connection, session);
    const enter = (room, connections) => {
      if (!room.join(session.player)) return false;
      connections[session.player.id] = connection;
      return true;
    };
    const remember = (joined) => this.blobs.put(connectionKey(connection), { ...session, room: joined ? code : null });
    const joined = await this.inRoom(code, enter, { beforeSending: remember, store });
    if (joined) return;
    const message = joined === false ? 'That room is full.' : 'There is no open room with that code.';
    await this.sockets.send(connection, { t: 'no-room', message });
  }

  async leaveRoom(connection, { player, room: code }) {
    if (!code) return;
    await this.inRoom(code, (room, connections) => {
      // They may already be back through a newer connection.
      if (connections[player.id] !== connection) return;
      delete connections[player.id];
      room.leave(player.id);
    });
  }

  /**
   * Load a room, let `act` change it, save it, and only then send messages and give points.
   * `act` runs again if someone else changed the room meanwhile.
   * @returns what `act` returned, or undefined if there is no such room
   */
  async inRoom(code, act, { beforeSending, keepTime = true, store } = {}) {
    store ??= (await this.db.read()).store;
    const done = await update(this.blobs, roomKey(code), (saved) => {
      if (!saved) return {};
      const outbox = new Map(); // playerId -> messages, with only the latest state of the room
      const rewards = [];
      const send = (id, message) => {
        const others = (outbox.get(id) ?? []).filter((m) => message.t !== 'room' || m.t !== 'room');
        outbox.set(id, [...others, message]);
      };
      const context = {
        // Points are given once the room is saved, so a repeated attempt can't give them twice.
        store: {
          decks: store.decks,
          deck: (id) => store.deck(id),
          addStat: (...args) => rewards.push((s) => s.addStat(...args)),
          addPoints: (...args) => rewards.push((s) => s.addPoints(...args)),
        },
        send,
        options: this.roomOptions,
        ownTimer: false,
      };
      const room = Room.load(saved.room, context);
      const { turn } = room;
      const connections = { ...saved.connections };
      const returned = act(room, connections);
      const after = { turn: room.turn, room: room.save(), connections };
      const changed = JSON.stringify(after) !== JSON.stringify(saved);
      return { save: changed ? after : undefined, result: { room, connections, outbox, rewards, returned, newTurn: room.turn !== turn } };
    });
    if (!done) return undefined;

    const { room, connections, outbox, rewards, returned } = done;
    await beforeSending?.(returned);
    const work = [];
    if (rewards.length) await this.db.write(({ store }) => rewards.forEach((give) => give(store)));
    if (keepTime && done.newTurn && room.deadline) work.push(this.startTimer({ code, turn: room.turn, deadline: room.deadline }));
    for (const [playerId, messages] of outbox) work.push(this.deliver(connections[playerId], messages));
    await Promise.all(work);
    return returned;
  }

  async deliver(connection, messages) {
    if (!connection) return;
    for (const message of messages) {
      if (!(await this.sockets.send(connection, message))) return this.disconnected(connection);
    }
  }

  /** Wait for a phase's deadline and move the game on, until players or another timer take over. */
  async runTimer({ code, turn, deadline }) {
    for (;;) {
      const left = deadline - Date.now();
      if (left > 0) {
        await pause(Math.min(left, TIMER_CHECK_MS));
        if (left <= TIMER_CHECK_MS) continue;
        const saved = await this.blobs.get(roomKey(code));
        if (saved?.value.turn !== turn) return;
        continue;
      }
      const next = await this.inRoom(
        code,
        (room) => {
          if (room.turn !== turn) return null;
          room.timeUp();
          return room.deadline && { turn: room.turn, deadline: room.deadline };
        },
        { keepTime: false },
      );
      if (!next) return;
      ({ turn, deadline } = next);
    }
  }
}
