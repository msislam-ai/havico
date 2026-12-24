import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACHIEVEMENTS,
  XP_RULES,
  buildAchievementView,
  computeFocusXp,
  computeGoalXp,
  computeProjectXp,
  computeTaskXp,
  detectHabitComeback,
  detectStreakRebuilt,
  levelFromTotalXp,
  normalizeTitleFingerprint,
  totalXpForLevel,
} from '../src/services/rewardDefinitions.js';

test('progressive level formula advances smoothly and never returns negative values', () => {
  assert.equal(totalXpForLevel(1), 0);
  assert.equal(totalXpForLevel(2), 100);
  assert.equal(totalXpForLevel(3), 300);
  assert.equal(totalXpForLevel(4), 600);
  assert.equal(totalXpForLevel(5), 1000);

  const l0 = levelFromTotalXp(-50);
  assert.equal(l0.level, 1);
  assert.equal(l0.total_xp, 0);
  assert.equal(l0.progress_percent, 0);

  const l1 = levelFromTotalXp(50);
  assert.equal(l1.level, 1);
  assert.equal(l1.xp_in_level, 50);
  assert.equal(l1.xp_to_next, 50);
  assert.equal(l1.progress_percent, 50);

  const l2 = levelFromTotalXp(100);
  assert.equal(l2.level, 2);
  assert.equal(l2.xp_in_level, 0);
  assert.equal(l2.xp_needed, 200);
  assert.equal(l2.progress_percent, 0);

  const l3 = levelFromTotalXp(300);
  assert.equal(l3.level, 3);
  assert.equal(l3.progress_percent, 0);
});

test('XP calculation rewards meaningful effort and blocks trivial focus spam', () => {
  assert.equal(computeTaskXp('low'), XP_RULES.task.low);
  assert.equal(computeTaskXp('medium'), XP_RULES.task.medium);
  assert.equal(computeTaskXp('high'), XP_RULES.task.high);
  assert.equal(computeTaskXp('urgent'), XP_RULES.task.urgent);

  assert.equal(computeGoalXp('urgent') > computeGoalXp('low'), true);
  assert.equal(computeProjectXp('high') > computeProjectXp('medium'), true);

  // Under 5 minutes earns 0 XP
  assert.equal(computeFocusXp(0), 0);
  assert.equal(computeFocusXp(120), 0);
  assert.equal(computeFocusXp(299), 0);
  // At least 5 minutes earns base XP, scales up to session cap
  assert.equal(computeFocusXp(300), XP_RULES.focus.baseXp);
  assert.equal(computeFocusXp(1800), XP_RULES.focus.baseXp + 5);
  assert.equal(computeFocusXp(10000), XP_RULES.focus.maxPerSession);
});

test('title fingerprinting normalizes casing and whitespace for delete-and-recreate dedup', () => {
  const a = normalizeTitleFingerprint('  Read  20   Pages ');
  const b = normalizeTitleFingerprint('read 20 pages');
  const c = normalizeTitleFingerprint('Write unit tests');
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('detectHabitComeback identifies returning after missed scheduled day and ignores continuous streaks', () => {
  const daily = { frequency: 'daily', days_of_week: 0, created_local_date: '2026-12-01' };
  // Continuous yesterday -> not a comeback
  assert.deepEqual(
    detectHabitComeback(daily, ['2026-12-01', '2026-12-02'], '2026-12-03'),
    { isComeback: false, missedDate: null }
  );
  // Missed Dec 2 -> returning on Dec 3 IS a comeback
  assert.deepEqual(
    detectHabitComeback(daily, ['2026-12-01'], '2026-12-03'),
    { isComeback: true, missedDate: '2026-12-02' }
  );
  // First-ever check-in on an older habit -> NOT a comeback
  assert.deepEqual(
    detectHabitComeback(daily, [], '2026-12-03'),
    { isComeback: false, missedDate: null }
  );
  // Brand new habit created today -> not a comeback
  const fresh = { frequency: 'daily', days_of_week: 0, created_local_date: '2026-12-03' };
  assert.deepEqual(
    detectHabitComeback(fresh, [], '2026-12-03'),
    { isComeback: false, missedDate: null }
  );
});

test('detectStreakRebuilt distinguishes first-ever streak from rebuilt broken streak', () => {
  const daily = { frequency: 'daily', days_of_week: 0, created_local_date: '2026-12-01' };
  // First ever 3-day streak -> NOT a rebuild
  const firstRun = detectStreakRebuilt(daily, ['2026-12-01', '2026-12-02', '2026-12-03'], '2026-12-03');
  assert.equal(firstRun.currentStreak, 3);
  assert.equal(firstRun.rebuilt, false);

  // Completed Dec 1, missed Dec 2, rebuilt Dec 3-5 -> IS a 3-day rebuild!
  const rebuilt = detectStreakRebuilt(
    daily,
    ['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05'],
    '2026-12-05'
  );
  assert.equal(rebuilt.currentStreak, 3);
  assert.equal(rebuilt.rebuilt, true);
  assert.equal(rebuilt.streakStart, '2026-12-03');
});

test('achievement catalog has unique keys and builds accurate locked/unlocked views', () => {
  const keys = ACHIEVEMENTS.map((a) => a.key);
  assert.equal(new Set(keys).size, keys.length);

  const def = ACHIEVEMENTS.find((a) => a.key === 'habit_streak_7');
  const locked = buildAchievementView(def, null, { best_habit_streak: 3 });
  assert.equal(locked.unlocked, false);
  assert.equal(locked.progress_current, 3);
  assert.equal(locked.progress_percent, 43);

  const unlocked = buildAchievementView(def, { unlocked_at: '2026-12-20T10:00:00Z' }, { best_habit_streak: 1 });
  assert.equal(unlocked.unlocked, true);
  assert.equal(unlocked.progress_percent, 100);
  assert.equal(unlocked.progress_current, 7);
});
