import { api, courseDecks, currentCourse, state } from '../api.js';
import { BADGES, levelInfo } from '../shared/progress.js';
import { attempt, courseName, h, progressBar, select } from '../ui.js';

export async function homeView(root, _params, reload) {
  const { me } = state;
  const course = currentCourse();
  const daily = course ? await api('GET', `/daily?course=${encodeURIComponent(course)}`).catch((error) => {
    if (error.status === 409) return null; // not enough words yet
    throw error;
  }) : null;
  const level = levelInfo(me.points);

  const dailyText = !daily ? 'Add more words to unlock it'
    : daily.finished ? `Done: ${daily.results.filter((r) => r.correct).length} of ${daily.total} right`
    : daily.started ? `Continue at question ${daily.results.length + 1} of ${daily.total}`
    : `${daily.total} questions, the same for everyone`;

  const tile = (href, icon, title, text, kind = '') =>
    h('a', { class: `tile ${kind}`, href }, h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon), h('strong', {}, title), h('small', {}, text));

  root.append(
    h('h1', {}, `Hi ${me.name}!`),
    h(
      'section',
      { class: 'card stats' },
      h('div', { class: 'level' }, h('strong', {}, `Level ${level.level}`), progressBar(level.progress, `${me.points} points, next level at ${level.to}`), h('small', {}, `${me.points} of ${level.to} points`)),
      h('div', { class: 'streak' }, h('strong', {}, `🔥 ${me.streak}`), h('small', {}, me.streak === 1 ? 'day in a row' : 'days in a row')),
    ),
    h(
      'label',
      { class: 'course' },
      h('span', {}, "I'm learning"),
      select(state.courses.map((c) => [c, courseName(c)]), course, (value) =>
        attempt(async () => {
          await api('PATCH', '/me', { course: value });
          reload();
        }),
      ),
    ),
    h(
      'div',
      { class: 'tiles' },
      tile('#/daily', daily?.finished ? '✅' : '📅', "Today's challenge", dailyText, 'wide accent'),
      tile('#/words/new', '🎒', "Add today's school words", 'Paste them or open a file', 'wide'),
      tile('#/practice', '🎯', 'Practice', 'Four solo games'),
      tile('#/live', '⚡', 'Play live', 'Race or team up'),
      tile('#/words', '🗂️', 'Word lists', `${courseDecks().length} for this language`),
      tile('#/board', '🏆', 'Ranking', 'This week and all time'),
    ),
    h('h2', {}, 'Badges'),
    h(
      'ul',
      { class: 'badges' },
      BADGES.map((b) => {
        const earned = b.earned(me.stats);
        return h('li', { class: earned ? 'earned' : '' }, h('span', { 'aria-hidden': 'true' }, earned ? b.icon : '🔒'), h('strong', {}, b.name), h('small', {}, b.how));
      }),
    ),
  );
}
