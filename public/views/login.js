import { downloadPractice } from '../download.js';
import { attempt, button, field, h } from '../ui.js';

const PROBLEMS = {
  'not-invited': 'This account has no invitation yet. Ask your group’s administrator for an invitation link.',
  'invite-used': 'This invitation was already used or has expired. Ask for a new one.',
  'other-account': 'This invitation is for a different Google account. Choose the account it was sent to.',
  blocked: 'Your access was removed. Ask your group’s administrator if you think this is a mistake.',
  'other-admin': 'This address belonged to a different Google account before, so it can’t be used here.',
  failed: 'Signing in did not work. Please try again.',
};

// A link to a live room should still lead there after signing in.
const PLACE_KEY = 'wordmates-return-to';

export function rememberPlace(name) {
  if (!['login', 'invite', 'home'].includes(name)) sessionStorage.setItem(PLACE_KEY, location.hash);
}

export function returnToPlace() {
  const place = sessionStorage.getItem(PLACE_KEY);
  sessionStorage.removeItem(PLACE_KEY);
  if (!place || place === location.hash) return false;
  location.hash = place;
  return true;
}

export function loginView(root, { login, invitation }, name, [param]) {
  const invite = name === 'invite' && invitation?.usable ? param : '';
  const problem = name === 'login' ? PROBLEMS[param] : name === 'invite' && !invite ? PROBLEMS['invite-used'] : null;

  const google = () =>
    h('a', { class: 'btn google', href: `/auth/google${invite ? `?invite=${encodeURIComponent(invite)}` : ''}` }, googleLogo(), 'Sign in with Google');

  // Only offered by the development server.
  const test = () =>
    h(
      'form',
      { class: 'stack', method: 'post', action: '/auth/test' },
      field('Test login: any email address', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'off' }), 'Google is not used here. Sign in as an administrator, or as someone who was invited.'),
      h('input', { type: 'hidden', name: 'invite', value: invite }),
      h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'),
    );

  root.append(
    h(
      'div',
      { class: 'welcome' },
      h('img', { src: '/icon.svg', alt: '', width: 72, height: 72 }),
      h('h1', {}, 'Wordmates'),
      h('p', {}, 'Learn words together: a new challenge every day, solo games, and live games with your classmates.'),
    ),
    h(
      'section',
      { class: 'card stack' },
      problem ? h('p', { class: 'warning', role: 'alert' }, problem) : '',
      invite ? h('p', {}, h('strong', {}, `Welcome, ${invitation.note}!`), ` ${invitation.invitedBy ?? 'Your group'} invited you. Sign in to join.`) : '',
      login === 'google' ? google() : test(),
      invite ? '' : h('p', { class: 'note' }, 'New here? You need an invitation link to join.'),
    ),
    h(
      'section',
      { class: 'card stack' },
      h('h2', {}, 'Practise without signing in'),
      h('p', {}, 'Download the practice games with the starter word lists as one file, and open it in the browser on your computer. You can paste your own words into it.'),
      button('Download for local practice', () => attempt(downloadPractice)),
    ),
  );
}

function googleLogo() {
  const logo = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  logo.setAttribute('viewBox', '0 0 48 48');
  logo.setAttribute('aria-hidden', 'true');
  const paths = [
    ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
    ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
    ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
    ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z'],
  ];
  for (const [fill, d] of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', fill);
    path.setAttribute('d', d);
    logo.append(path);
  }
  return logo;
}
