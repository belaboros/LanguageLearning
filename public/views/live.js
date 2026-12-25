// Live games. The server sends the whole room after every change, and this screen draws it.
import { api, courseDecks, state } from '../api.js';
import { speak } from '../speech.js';
import { attempt, button, field, h, langName, optionButtons, select, TASKS, timerBar, toast } from '../ui.js';

const MODES = {
  race: { icon: '🏁', name: 'Race', text: 'Same question for everyone. Faster right answers score more.' },
  team: { icon: '🤝', name: 'Team', text: 'Clear one board together. One of you picks a word, someone else finds its meaning.' },
};
const RECONNECT_MS = 2000;
// Some hosts close a connection that is silent for 10 minutes, such as in a waiting room.
const KEEP_ALIVE_MS = 4 * 60000;

export function liveView(root, [code]) {
  let socket;
  let room = null;
  let left = false;
  let retry;
  let spoken = null; // the last solved task that was read aloud
  let warnedAttempt = 0;
  let ended = null; // why the server ended the connection
  let newest = 0; // version of the latest room shown

  const send = (message) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    else toast('Connecting…');
  };

  function connect() {
    let opened = false;
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`);
    socket.onopen = () => {
      opened = true;
      send({ t: 'hello' });
    };
    socket.onmessage = ({ data }) => receive(JSON.parse(data));
    socket.onclose = async ({ code }) => {
      const reason = ended ?? code;
      ended = null;
      if (left) return;
      // Some servers refuse a visitor without giving the browser a reason.
      const signedOut = reason === 4001 || (!opened && (await api('GET', '/session').then((s) => !s.me, () => false)));
      if (left) return;
      if (signedOut) return message('You are signed out.', 'Sign in again', () => location.reload());
      if (reason === 4002) return message('You opened live play in another tab or window.', 'Play here instead');
      if (room) toast('Connection lost. Reconnecting…');
      retry = setTimeout(connect, RECONNECT_MS);
    };
  }

  function receive(msg) {
    if (msg.t === 'closed') {
      ended = msg.reason; // sent by servers that can't choose a close code
      socket.close();
    } else if (msg.t === 'ready') {
      newest = 0;
      const target = room?.code ?? code;
      if (target) send({ t: 'join', code: target });
    } else if (msg.t === 'room') {
      if (msg.room.code === room?.code && msg.room.version < newest) return; // overtaken by a newer one
      newest = msg.room.version;
      room = msg.room;
      // Keep the code in the address without reloading the screen, so a refresh returns to the room.
      history.replaceState(null, '', `#/live/${room.code}`);
      draw();
    } else if (msg.t === 'no-room') {
      room = null;
      code = null;
      history.replaceState(null, '', '#/live');
      entrance();
      toast(msg.message);
    } else if (msg.t === 'error') {
      toast(msg.message);
    }
  }

  function message(text, label, action = connect) {
    root.replaceChildren(h('div', { class: 'card empty' }, h('p', {}, text), button(label, action, 'primary')));
  }

  function entrance() {
    const input = h('input', { class: 'code-input', maxlength: 4, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCD', 'aria-label': 'Room code' });
    root.replaceChildren(
      h('h1', {}, 'Play live'),
      h('div', { class: 'tiles' }, Object.values(MODES).map((m) => h('div', { class: 'tile still' }, h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, m.icon), h('strong', {}, m.name), h('small', {}, m.text)))),
      h('section', { class: 'card stack' }, h('h2', {}, 'Start a room'), h('p', {}, 'You get a code to share with your classmates.'), button('Create a room', () => send({ t: 'create', deckId: courseDecks()[0]?.id }), 'primary')),
      h(
        'form',
        {
          class: 'card stack',
          onsubmit: (event) => {
            event.preventDefault();
            send({ t: 'join', code: input.value.trim() });
          },
        },
        h('h2', {}, 'Join a room'),
        h('div', { class: 'row' }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Join')),
      ),
    );
  }

  const playerName = (id) => room.players.find((p) => p.id === id)?.name ?? 'Someone';
  const isHost = () => room.hostId === room.you;
  const leave = () => {
    send({ t: 'leave' });
    room = null;
    code = null;
    history.replaceState(null, '', '#/live');
    entrance();
  };

  /** Read a solved word aloud once, even if the same state is drawn again. */
  function speakOnce(key, text) {
    if (spoken === key) return;
    spoken = key;
    speak(text, room.deck.foreignLang);
  }

  function draw() {
    // Redrawing replaces every element, so put the keyboard focus back where it was.
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const screens = { lobby, countdown, question, reveal: question, team, finished };
    root.replaceChildren(...screens[room.phase]().filter(Boolean));
    if (focused) root.querySelector(`[data-key="${focused}"]`)?.focus();
  }

  const playerChips = (extra) =>
    h('ul', { class: 'chips' }, room.players.map((p) => h('li', { class: p.connected ? '' : 'away' }, h('span', {}, p.avatar), p.name, extra?.(p))));

  function lobby() {
    const host = isHost();
    const link = `${location.origin}/#/live/${room.code}`;
    const settings = (change) => send({ t: 'settings', mode: room.mode, deckId: room.deck?.id, ...change });
    return [
      h(
        'section',
        { class: 'card stack center' },
        h('p', {}, 'Room code'),
        h('p', { class: 'code' }, room.code),
        button('Copy invitation link', () =>
          attempt(async () => {
            try {
              await navigator.clipboard.writeText(link);
            } catch {
              throw new Error(`Copy this address: ${link}`);
            }
            toast(location.hostname === 'localhost' ? 'Copied. It only works on this computer; others need the network address.' : 'Link copied.');
          }), '', { 'data-key': 'copy' }),
      ),
      h('h2', {}, `Players (${room.players.length})`),
      playerChips((p) => p.id === room.hostId && h('small', {}, 'host')),
      h(
        'div',
        { class: 'tiles', role: 'group', 'aria-label': 'Game' },
        Object.entries(MODES).map(([id, m]) =>
          h(
            'button',
            { type: 'button', class: `tile ${room.mode === id ? 'on' : ''}`, 'aria-pressed': String(room.mode === id), disabled: !host, 'data-key': `mode-${id}`, onclick: () => settings({ mode: id }) },
            h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, m.icon),
            h('strong', {}, m.name),
            h('small', {}, m.text),
          ),
        ),
      ),
      host
        ? field('Word list', select(state.decks.map((d) => [d.id, `${d.title} (${langName(d.foreignLang)})`]), room.deck?.id, (deckId) => settings({ deckId })))
        : h('p', { class: 'center' }, `Word list: ${room.deck?.title ?? 'none'}`),
      host
        ? button(room.players.length < 2 ? 'Waiting for another player…' : 'Start the game', () => send({ t: 'start' }), 'primary', { disabled: room.players.length < 2, 'data-key': 'start' })
        : h('p', { class: 'note center' }, `${playerName(room.hostId)} starts the game.`),
      button('Leave', leave, 'quiet', { 'data-key': 'leave' }),
    ];
  }

  const countdown = () => [
    h('section', { class: 'card stack center' }, h('p', { class: 'big' }, MODES[room.mode].icon), h('h1', {}, 'Get ready!'), h('p', {}, MODES[room.mode].text), timerBar(room.limit, room.remaining)),
    playerChips(),
  ];

  function question() {
    const { race, deck, phase } = room;
    const revealed = phase === 'reveal';
    const askForeign = race.type === 'meaning';
    if (revealed && race.correct) speakOnce(`race-${race.round}`, race.foreign);
    if (!revealed && race.round === 0) spoken = null;
    return [
      h('p', { class: 'task' }, `${race.round + 1} of ${race.rounds} · ${TASKS[race.type]}`),
      timerBar(room.limit, room.remaining),
      h('div', { class: 'flash', lang: askForeign ? deck.foreignLang : deck.nativeLang }, race.prompt),
      optionButtons(race.options, {
        onpick: (choice) => send({ t: 'answer', round: race.round, choice }),
        choice: race.choice,
        solution: race.solution,
        disabled: revealed || race.choice !== null,
        lang: askForeign ? deck.nativeLang : deck.foreignLang,
      }),
      h(
        'p',
        { class: 'center status', role: 'status' },
        revealed ? (race.correct ? `Right! +${race.gained}` : race.choice === null ? 'Time is up.' : 'Not this time.')
        : race.choice !== null ? 'Waiting for the others…'
        : '',
      ),
      scores(),
    ];
  }

  const byScore = () => [...room.players].sort((a, b) => b.score - a.score);
  const scores = () =>
    h(
      'ol',
      { class: 'ranking card' },
      byScore().map((p, i) =>
        h('li', { class: p.id === room.you ? 'me' : '' }, h('b', { class: 'place' }, i + 1), h('span', { class: 'avatar' }, p.avatar), h('span', { class: 'name' }, p.name), p.answered && h('small', {}, 'answered'), !p.connected && h('small', {}, 'away'), h('strong', {}, p.score)),
      ),
    );

  function team() {
    const { team: board, deck } = room;
    const { last } = board;
    if (!last) {
      spoken = null;
      warnedAttempt = 0;
    } else if (last.correct) {
      speakOnce(`team-${last.n}`, last.foreign);
    }
    const justWrong = last && !last.correct && warnedAttempt !== last.n;
    if (last) warnedAttempt = last.n;
    const mine = board.foreign.find((c) => c.pickedBy.includes(room.you));
    const others = board.foreign.some((c) => c.pickedBy.some((id) => id !== room.you));

    const wordCard = (c, i) =>
      h(
        'button',
        { type: 'button', class: `pair ${c.solved ? 'solved' : c === mine ? 'chosen' : c.pickedBy.length ? 'held' : ''}`, disabled: c.solved, 'data-key': `word-${i}`, onclick: () => send({ t: 'word', index: i }) },
        c.text,
        c.pickedBy.length > 0 && h('small', {}, c.pickedBy.map((id) => (id === room.you ? 'you' : playerName(id))).join(', ')),
      );
    const meaningCard = (c, i) =>
      h('button', { type: 'button', class: `pair ${c.solved ? 'solved' : ''}`, disabled: c.solved, 'data-key': `meaning-${i}`, onclick: () => send({ t: 'meaning', index: i }) }, c.text);

    return [
      h('div', { class: 'row' }, h('strong', { 'aria-label': `${board.hearts} of ${board.maxHearts} hearts left`, class: justWrong ? 'hearts hit' : 'hearts' }, '❤️'.repeat(board.hearts) + '🤍'.repeat(board.maxHearts - board.hearts)), h('span', {}, `${board.solved} of ${board.total} pairs`)),
      timerBar(room.limit, room.remaining),
      h(
        'p',
        { class: 'task', role: 'status' },
        others ? 'A teammate holds up a word. Find its meaning!' : mine ? 'Now a teammate has to find the meaning.' : 'Pick a word for your teammates.',
      ),
      h('div', { class: 'board' }, h('div', { class: 'column', lang: deck.foreignLang }, board.foreign.map(wordCard)), h('div', { class: 'column', lang: deck.nativeLang }, board.native.map(meaningCard))),
      last &&
        h('p', { class: `center status ${last.correct ? 'yes' : 'no'}` }, last.correct ? `${[...new Set(last.by)].map(playerName).join(' and ')}: ${last.foreign} = ${last.native}` : `${playerName(last.by[0])} tried “${last.native}”, but it doesn't fit.`),
      playerChips((p) => h('small', {}, p.connected ? p.solved : 'away')),
    ];
  }

  function finished() {
    const me = room.players.find((p) => p.id === room.you);
    const best = byScore()[0];
    const won = room.mode === 'team' ? room.team.won : best.score > 0 && me.score === best.score;
    const last = room.team?.last;
    if (won && room.mode === 'team' && last) speakOnce(`team-${last.n}`, last.foreign);
    const headline = room.mode === 'team' ? (won ? 'You did it together!' : `${room.team.solved} of ${room.team.total} pairs. So close!`)
      : won ? 'You won!'
      : best.score > 0 ? `${best.name} won!`
      : 'Nobody scored this time.';
    return [
      h('section', { class: 'card stack center' }, h('p', { class: 'big' }, won ? '🏆' : room.mode === 'team' ? '💪' : '👏'), h('h1', {}, headline), h('p', {}, `+${me.earned} points for the ranking`)),
      room.mode === 'race' ? scores() : playerChips((p) => h('small', {}, `${p.solved} pairs`)),
      isHost()
        ? button('Play again', () => send({ t: 'start' }), 'primary', { 'data-key': 'start', disabled: room.players.filter((p) => p.connected).length < 2 })
        : h('p', { class: 'note center' }, `${playerName(room.hostId)} can start another game.`),
      isHost() && button('Change the game', () => send({ t: 'settings' }), '', { 'data-key': 'settings' }),
      button('Leave', leave, 'quiet', { 'data-key': 'leave' }),
    ];
  }

  if (code) root.append(h('p', { class: 'center' }, 'Joining the room…'));
  else entrance();
  connect();
  const keepAlive = setInterval(() => socket.readyState === WebSocket.OPEN && send({ t: 'ping' }), KEEP_ALIVE_MS);

  return () => {
    left = true;
    clearInterval(keepAlive);
    clearTimeout(retry);
    socket.close();
  };
}
