import { api, state } from '../api.js';
import { attempt, button, field, h, toast } from '../ui.js';

const AVATARS = ['🦊', '🐼', '🐸', '🦉', '🐙', '🦄', '🐯', '🐧', '🦖', '🐝', '🐢', '🦁'];

export function profileView(root, _params, reload) {
  const isNew = !state.me.name;
  let avatar = state.me.avatar ?? AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const name = h('input', { maxlength: 20, autocomplete: 'nickname', required: true, value: state.me.name ?? state.me.suggestedName ?? '' });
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
      await api('PATCH', '/me', profile);
      if (isNew) reload();
      else {
        toast('Saved.');
        location.hash = '#/home';
      }
    });
  }

  root.append(
    isNew &&
      h(
        'div',
        { class: 'welcome' },
        h('img', { src: '/icon.svg', alt: '', width: 72, height: 72 }),
        h('h1', {}, 'Welcome!'),
        h('p', {}, 'Choose how your classmates will see you.'),
      ) || h('h1', {}, 'Your profile'),
    h(
      'form',
      { class: 'card stack', onsubmit: save },
      field('Nickname', name, 'Your classmates see this, but not your email address.'),
      pictures,
      h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Start learning' : 'Save'),
      !isNew && button('Cancel', () => (location.hash = '#/home'), 'quiet'),
    ),
    // A plain form, so signing out also works as a normal page visit.
    h(
      'form',
      { class: 'signout', method: 'post', action: '/auth/logout' },
      h('small', {}, `Signed in as ${state.me.email}`),
      h('button', { class: 'btn', type: 'submit' }, 'Sign out'),
      h('button', { class: 'btn', type: 'submit', formaction: '/auth/logout-everywhere' }, 'Sign out on all devices'),
    ),
  );
  if (isNew) name.focus();
}
