// Levels and badges, worked out from a player's points and statistics.

/** Level 2 needs 50 points, level 3 needs 200, level 4 needs 450, and so on. */
export function levelInfo(points) {
  const level = Math.floor(Math.sqrt(points / 50)) + 1;
  const from = 50 * (level - 1) ** 2;
  const to = 50 * level ** 2;
  return { level, from, to, progress: (points - from) / (to - from) };
}

export const BADGES = [
  { id: 'first-daily', icon: '🌱', name: 'First step', how: 'Finish a daily challenge', earned: (s) => s.dailies >= 1 },
  { id: 'streak-3', icon: '🔥', name: 'On a roll', how: 'Finish the daily challenge 3 days in a row', earned: (s) => s.bestStreak >= 3 },
  { id: 'streak-7', icon: '🌋', name: 'Whole week', how: 'Finish the daily challenge 7 days in a row', earned: (s) => s.bestStreak >= 7 },
  { id: 'perfect', icon: '💎', name: 'Flawless', how: 'Get every daily question right', earned: (s) => s.perfectDailies >= 1 },
  { id: 'race-win', icon: '🏁', name: 'Fastest', how: 'Win a race against classmates', earned: (s) => s.raceWins >= 1 },
  { id: 'team-win', icon: '🤝', name: 'Team player', how: 'Clear a board as a team', earned: (s) => s.teamWins >= 1 },
  { id: 'practice-100', icon: '📚', name: 'Bookworm', how: 'Get 100 practice answers right', earned: (s) => s.practiceCorrect >= 100 },
];
