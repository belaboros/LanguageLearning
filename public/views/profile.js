import { api, session, state } from '../api.js';
import { attempt, button, field, h } from '../ui.js';

const AVATARS = ['🦊', '🐼', '🐸', '🦉', '🐙', '🦄', '🐯', '🐧', '🦖', '🐝', '🐢', '🦁'];

export function profileView(root, _params, reload) {
  const isNew = !state.me;
  let avatar = state.me?.avatar ?? AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const name = h('input', { maxlength: 20, autocomplete: 'nickname', required: true, value: state.me?.name ?? '' });
  const pictures = h('div', { class: 'avatars', role: 'group', 'aria-label': 'Your picture' });
  const drawPictures = () =>
    pictures.replaceChildren(
      ...AVATARS.map((a) =>
        h('button', { type: 'button', 'aria-pressed': String(a === avatar), onclick: () => ((avatar = a), drawPictures()) }, a),
      ),
    );
  drawPictures();

  async function save(event) {
    event.preventDefault();
    await attempt(async () => {
      const profile = { name: name.value, avatar };
      if (isNew) session.token = (await api('POST', '/players', profile)).token;
      else await api('PATCH', '/me', profile);
      // A new player who followed an invitation link stays on it.
      if (isNew) reload();
      else location.hash = '#/home';
    });
  }

  root.append(
    isNew &&
      h(
        'div',
        { class: 'welcome' },
        h('img', { src: '/icon.svg', alt: '', width: 72, height: 72 }),
        h('h1', {}, 'Wordmates'),
        h('p', {}, 'Learn words together: a new challenge every day, solo games, and live games with your classmates.'),
      ) || h('h1', {}, 'Your profile'),
    h(
      'form',
      { class: 'card stack', onsubmit: save },
      field('Nickname', name, 'Your classmates will see this.'),
      pictures,
      h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Start learning' : 'Save'),
      !isNew && button('Cancel', () => (location.hash = '#/home'), 'quiet'),
    ),
  );
  if (isNew) name.focus();
}
