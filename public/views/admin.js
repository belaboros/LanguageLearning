// For administrators: invite people and manage who has access. The server checks every request too.
import { api, state } from '../api.js';
import { attempt, button, field, h, toast } from '../ui.js';

export async function adminView(root, _params, reload) {
  if (!state.me.admin) {
    root.append(h('p', { class: 'card empty' }, 'Only administrators can open this page.'));
    return;
  }
  const { invitations, members } = await api('GET', '/admin');
  const linkFor = (code) => `${location.origin}/#/invite/${code}`;

  const copy = (code) =>
    attempt(async () => {
      try {
        await navigator.clipboard.writeText(linkFor(code));
      } catch {
        throw new Error('The browser did not allow copying. Select the link and copy it yourself.');
      }
      toast('Link copied. Send it to the person you are inviting.');
    });

  const change = (action) =>
    attempt(async () => {
      await action();
      reload();
    });

  const note = h('input', { required: true, maxlength: 40, autocomplete: 'off' });
  const email = h('input', { type: 'email', maxlength: 200, autocomplete: 'off' });
  const invite = (event) => {
    event.preventDefault();
    change(() => api('POST', '/admin/invitations', { note: note.value, email: email.value }));
  };

  root.append(
    h('h1', {}, 'Members'),
    h(
      'form',
      { class: 'card stack', onsubmit: invite },
      h('h2', {}, 'Invite someone'),
      field('Name', note, 'So you remember who the link is for.'),
      field('Google account (optional)', email, 'If you fill this in, only this account can use the invitation.'),
      h('button', { class: 'btn primary', type: 'submit' }, 'Create invitation link'),
    ),
    h('h2', {}, 'Open invitations'),
    invitations.length
      ? h(
          'ul',
          { class: 'card people' },
          invitations.map((i) =>
            h(
              'li',
              {},
              h(
                'div',
                { class: 'about' },
                h('strong', {}, i.note),
                h('small', {}, [i.email, i.expired ? 'expired' : `created ${i.created}`, i.invitedBy && `by ${i.invitedBy}`].filter(Boolean).join(' · ')),
                i.expired ? '' : h('input', { readonly: true, value: linkFor(i.code), 'aria-label': `Invitation link for ${i.note}`, onfocus: (e) => e.target.select() }),
              ),
              h(
                'div',
                { class: 'row' },
                i.expired ? '' : button('Copy link', () => copy(i.code), 'small', { 'aria-label': `Copy link for ${i.note}` }),
                button('Cancel', () => change(() => api('DELETE', `/admin/invitations?code=${i.code}`)), 'small danger', { 'aria-label': `Cancel invitation for ${i.note}` }),
              ),
            ),
          ),
        )
      : h('p', { class: 'note' }, 'None. A link works once and for 14 days.'),
    h('h2', {}, `Members (${members.length})`),
    h(
      'ul',
      { class: 'card people' },
      members.map((m) =>
        h(
          'li',
          { class: m.blocked ? 'blocked' : '' },
          h('div', { class: 'about' }, h('strong', {}, `${m.avatar ?? ''} ${m.name ?? 'No name yet'}`), h('small', {}, m.email), h('small', {}, m.blocked ? 'Access removed' : `Joined ${m.joined}`)),
          m.admin
            ? h('small', {}, 'Administrator')
            : m.blocked
              ? button('Restore access', () => change(() => api('POST', '/admin/access', { id: m.id, blocked: false })), 'small')
              : button('Remove access', () => change(() => api('POST', '/admin/access', { id: m.id, blocked: true })), 'small danger', { 'aria-label': `Remove access for ${m.name ?? m.email}` }),
        ),
      ),
    ),
    h('p', { class: 'note' }, 'Removing access signs the person out at once. Their points and lists are kept.'),
  );
}
