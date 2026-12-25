// Live connections: signs players in over a WebSocket and passes their messages to their room.
import { randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { sameOrigin } from './origin.js';
import { Room } from './room.js';

// No I, L, O, 0 or 1, which are easy to mix up when read aloud.
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PING_MS = 30000;
const EMPTY_ROOM_MS = 60000;
const OPEN = 1;

export const randomCode = () =>
  Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');

export function attachLobby(httpServer, store, auth, roomOptions) {
  const wss = new WebSocketServer({ server: httpServer, path: '/live', maxPayload: 4096 });
  const rooms = new Map();
  const sockets = new Map(); // playerId -> their one live connection

  const sendTo = (socket, message) => {
    if (socket?.readyState === OPEN) socket.send(JSON.stringify(message));
  };

  const newCode = () => {
    let code;
    do code = randomCode();
    while (rooms.has(code));
    return code;
  };

  function leaveRoom(socket) {
    const { room, player } = socket;
    socket.room = null;
    if (!room) return;
    room.leave(player.id);
    // Keep an empty room for a moment, so reloading the page doesn't end it.
    if (!room.connected.length) {
      setTimeout(() => {
        if (room.connected.length) return;
        room.close();
        rooms.delete(room.code);
      }, EMPTY_ROOM_MS).unref();
    }
  }

  function enterRoom(socket, room) {
    if (socket.room === room) return;
    leaveRoom(socket);
    if (room.join(socket.player)) socket.room = room;
    else sendTo(socket, { t: 'no-room', message: 'That room is full.' });
  }

  const actions = {
    create(socket, { deckId }) {
      const room = new Room(newCode(), {
        store,
        send: (id, message) => sendTo(sockets.get(id), message),
        options: roomOptions,
      });
      if (store.deck(deckId)) room.deckId = deckId;
      rooms.set(room.code, room);
      enterRoom(socket, room);
    },
    join(socket, { code }) {
      const room = rooms.get(String(code).toUpperCase());
      if (room) enterRoom(socket, room);
      else sendTo(socket, { t: 'no-room', message: 'There is no open room with that code.' });
    },
    leave: leaveRoom,
    settings: (socket, message) => socket.room?.configure(socket.player.id, message),
    start: (socket) => socket.room?.start(socket.player.id),
    answer: (socket, { round, choice }) => socket.room?.answer(socket.player.id, round, choice),
    word: (socket, { index }) => socket.room?.pickWord(socket.player.id, index),
    meaning: (socket, { index }) => socket.room?.pickMeaning(socket.player.id, index),
  };

  function signIn(socket, req) {
    const player = sameOrigin(req, auth.publicUrl) ? auth.playerFrom(req) : null;
    if (!player?.name) return socket.close(4001, 'not signed in');
    const previous = sockets.get(player.id);
    if (previous) {
      leaveRoom(previous);
      previous.close(4002, 'opened elsewhere');
    }
    socket.player = player;
    sockets.set(player.id, socket);
    sendTo(socket, { t: 'ready' });
  }

  wss.on('connection', (socket, req) => {
    socket.alive = true;
    socket.on('pong', () => (socket.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      leaveRoom(socket);
      if (socket.player && sockets.get(socket.player.id) === socket) sockets.delete(socket.player.id);
    });
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      if (socket.player && Object.hasOwn(actions, message.t)) actions[message.t](socket, message);
    });
    signIn(socket, req);
  });

  // Notice players whose connection vanished without closing, such as a phone leaving Wi-Fi.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.alive) {
        socket.terminate();
        continue;
      }
      socket.alive = false;
      socket.ping();
    }
  }, PING_MS);

  return {
    /** End a player's live connection, after signing out or losing access. */
    disconnect(playerId) {
      sockets.get(playerId)?.close(4001, 'signed out');
    },
    close() {
      clearInterval(heartbeat);
      for (const room of rooms.values()) room.close();
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    },
  };
}
