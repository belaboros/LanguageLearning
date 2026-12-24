import { api, state } from '../api.js';
import { button, h } from '../ui.js';

export async function boardView(root) {
  const boards = await api('GET', '/leaderboard');
  let period = 'week';

  function draw() {
    const rows = boards[period];
    const tab = (id, label) => button(label, () => ((period = id), draw()), 'tab', { 'aria-pressed': String(period === id) });
    root.replaceChildren(
      h('h1', {}, 'Ranking'),
      h('div', { class: 'tabs' }, tab('week', 'This week'), tab('all', 'All time')),
      rows.length
        ? h(
            'ol',
            { class: 'ranking card' },
            rows.map((row, i) =>
              h(
                'li',
                { class: row.id === state.me.id ? 'me' : '' },
                h('b', { class: 'place' }, ['🥇', '🥈', '🥉'][i] ?? i + 1),
                h('span', { class: 'avatar' }, row.avatar),
                h('span', { class: 'name' }, row.name),
                row.streak > 1 && h('small', {}, `🔥 ${row.streak}`),
                h('strong', {}, row.points),
              ),
            ),
          )
        : h('p', { class: 'card empty' }, 'No points yet. Finish a challenge to be the first here.'),
      h('p', { class: 'note' }, 'Points come from daily challenges, live games and practice (up to 50 practice points a day).'),
    );
  }
  draw();
}
