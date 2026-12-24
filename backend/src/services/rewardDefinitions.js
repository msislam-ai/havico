import crypto from 'node:crypto';
import { addDays, isDateString, isHabitScheduled } from './habits.js';

export const XP_RULES = Object.freeze({
  task: Object.freeze({
    low: 10,
    medium: 15,
    high: 25,
    urgent: 35,
    dailyCap: 250,
  }),
  habit: Object.freeze({
    checkin: 15,
    allDoneDay: 25,
    comebackBonus: 20,
    dailyCap: 180,
  }),
  goal: Object.freeze({
    milestone: 25,
    complete: Object.freeze({
      low: 40,
      medium: 60,
      high: 90,
      urgent: 120,
    }),
  }),
  project: Object.freeze({
    complete: Object.freeze({
      low: 60,
      medium: 90,
      high: 120,
      urgent: 150,
    }),
  }),
  focus: Object.freeze({
    minSeconds: 300, // 5 minutes minimum real focus to prevent spam clicks
    baseXp: 10,
    bonusPer15Min: 5,
    maxPerSession: 40,
    dailyCap: 160,
  }),
  recovery: Object.freeze({
    checkin: 20,
    complete: 100,
    dailyCap: 160,
  }),
});

export const ACHIEVEMENTS = Object.freeze([
  // Habits
  {
    key: 'first_habit',
    category: 'habits',
    title: 'First Step',
    description: 'Complete your first habit check-in.',
    tier: 'bronze',
    xp_reward: 25,
    target: 1,
    metric: 'habits_completed',
  },
  {
    key: 'habit_streak_3',
    category: 'habits',
    title: 'Spark Kept',
    description: 'Maintain a 3-day habit streak.',
    tier: 'bronze',
    xp_reward: 40,
    target: 3,
    metric: 'best_habit_streak',
  },
  {
    key: 'habit_streak_7',
    category: 'habits',
    title: 'One Strong Week',
    description: 'Maintain a 7-day habit streak.',
    tier: 'silver',
    xp_reward: 75,
    target: 7,
    metric: 'best_habit_streak',
  },
  {
    key: 'habit_streak_30',
    category: 'habits',
    title: 'Monthly Rhythm',
    description: 'Maintain a 30-day habit streak.',
    tier: 'gold',
    xp_reward: 200,
    target: 30,
    metric: 'best_habit_streak',
  },
  {
    key: 'habit_streak_100',
    category: 'habits',
    title: 'Century Habit',
    description: 'Maintain a 100-day habit streak.',
    tier: 'platinum',
    xp_reward: 500,
    target: 100,
    metric: 'best_habit_streak',
  },
  {
    key: 'habits_all_done_1',
    category: 'habits',
    title: 'Clean Sweep',
    description: 'Complete all planned habits in a single day.',
    tier: 'bronze',
    xp_reward: 35,
    target: 1,
    metric: 'all_habits_days',
  },
  {
    key: 'habits_all_done_7',
    category: 'habits',
    title: 'Steady Weeks',
    description: 'Complete all planned habits on 7 separate days.',
    tier: 'gold',
    xp_reward: 150,
    target: 7,
    metric: 'all_habits_days',
  },

  // Tasks & Goals
  {
    key: 'first_task',
    category: 'tasks_goals',
    title: 'Momentum Started',
    description: 'Complete your first task.',
    tier: 'bronze',
    xp_reward: 25,
    target: 1,
    metric: 'tasks_completed',
  },
  {
    key: 'tasks_5_in_day',
    category: 'tasks_goals',
    title: 'Focused Finish',
    description: 'Complete 5 distinct tasks in a single day.',
    tier: 'silver',
    xp_reward: 60,
    target: 5,
    metric: 'max_tasks_in_day',
  },
  {
    key: 'tasks_total_25',
    category: 'tasks_goals',
    title: 'Consistent Finisher',
    description: 'Complete 25 rewarded tasks.',
    tier: 'gold',
    xp_reward: 150,
    target: 25,
    metric: 'tasks_completed',
  },
  {
    key: 'first_goal',
    category: 'tasks_goals',
    title: 'Goal Reached',
    description: 'Complete your first goal.',
    tier: 'silver',
    xp_reward: 75,
    target: 1,
    metric: 'goals_completed',
  },
  {
    key: 'first_important_goal',
    category: 'tasks_goals',
    title: 'What Matters Most',
    description: 'Complete a high or urgent priority goal.',
    tier: 'gold',
    xp_reward: 120,
    target: 1,
    metric: 'important_goals_completed',
  },
  {
    key: 'first_project',
    category: 'tasks_goals',
    title: 'Project Shipped',
    description: 'Finish a project with at least one completed task.',
    tier: 'silver',
    xp_reward: 100,
    target: 1,
    metric: 'projects_completed',
  },

  // Consistency
  {
    key: 'weekly_routine_kept',
    category: 'consistency',
    title: 'Routine Kept',
    description: 'Hit a weekly habit target for a full week.',
    tier: 'silver',
    xp_reward: 60,
    target: 1,
    metric: 'weekly_targets_met',
  },
  {
    key: 'daily_plan_consistent_3',
    category: 'consistency',
    title: 'Three-Day Flow',
    description: 'Finish all planned daily tasks and habits on 3 days.',
    tier: 'silver',
    xp_reward: 80,
    target: 3,
    metric: 'daily_plans_completed',
  },
  {
    key: 'daily_plan_consistent_7',
    category: 'consistency',
    title: 'Trusted System',
    description: 'Finish all planned daily tasks and habits on 7 days.',
    tier: 'gold',
    xp_reward: 160,
    target: 7,
    metric: 'daily_plans_completed',
  },
  {
    key: 'focus_milestone_5',
    category: 'consistency',
    title: 'Deep Worker',
    description: 'Complete 5 focused sessions of at least 5 minutes.',
    tier: 'silver',
    xp_reward: 75,
    target: 5,
    metric: 'focus_sessions_rewarded',
  },

  // Recovery
  {
    key: 'first_comeback',
    category: 'recovery',
    title: 'Back on Track',
    description: 'Return to a habit after missing a scheduled day.',
    tier: 'bronze',
    xp_reward: 40,
    target: 1,
    metric: 'comebacks_count',
  },
  {
    key: 'comeback_3',
    category: 'recovery',
    title: 'Resilient Return',
    description: 'Come back after missed habit days 3 times.',
    tier: 'silver',
    xp_reward: 90,
    target: 3,
    metric: 'comebacks_count',
  },
  {
    key: 'streak_rebuilt_3',
    category: 'recovery',
    title: 'Rebuilt Rhythm',
    description: 'Rebuild a 3-day habit streak after a previous break.',
    tier: 'silver',
    xp_reward: 80,
    target: 3,
    metric: 'rebuilt_streak_max',
  },
  {
    key: 'streak_rebuilt_7',
    category: 'recovery',
    title: 'Stronger Comeback',
    description: 'Rebuild a 7-day habit streak after a previous break.',
    tier: 'gold',
    xp_reward: 150,
    target: 7,
    metric: 'rebuilt_streak_max',
  },
  {
    key: 'recovery_day_7',
    category: 'recovery',
    title: 'Seven Days Clear',
    description: 'Complete 7 check-ins in a single recovery attempt.',
    tier: 'silver',
    xp_reward: 75,
    target: 7,
    metric: 'recovery_attempt_days',
  },
  {
    key: 'recovery_day_30',
    category: 'recovery',
    title: 'Thirty Days Strong',
    description: 'Complete 30 check-ins in a single recovery attempt.',
    tier: 'gold',
    xp_reward: 200,
    target: 30,
    metric: 'recovery_attempt_days',
  },
  {
    key: 'recovery_challenge_complete',
    category: 'recovery',
    title: 'New Chapter',
    description: 'Finish a full personal recovery challenge.',
    tier: 'platinum',
    xp_reward: 250,
    target: 1,
    metric: 'recovery_challenges_completed',
  },
]);

export const ACHIEVEMENT_MAP = new Map(ACHIEVEMENTS.map((item) => [item.key, item]));

/**
 * Cumulative XP required to reach a given level (1-indexed).
 * L1: 0, L2: 100, L3: 300, L4: 600, L5: 1000, L6: 1500, L10: 4500.
 */
export function totalXpForLevel(level) {
  const safeLevel = Math.max(1, Math.floor(Number(level) || 1));
  return 50 * (safeLevel - 1) * safeLevel;
}

/**
 * Deterministic progressive level calculation from total lifetime XP.
 * Never returns negative values or level < 1.
 */
export function levelFromTotalXp(rawTotalXp) {
  const totalXp = Math.max(0, Math.floor(Number(rawTotalXp) || 0));
  let level = 1;
  while (totalXp >= totalXpForLevel(level + 1)) {
    level++;
  }
  const floorXp = totalXpForLevel(level);
  const nextXp = totalXpForLevel(level + 1);
  const xpInLevel = totalXp - floorXp;
  const xpNeeded = nextXp - floorXp;
  const progressPercent = xpNeeded > 0 ? Math.min(100, Math.max(0, Math.round((xpInLevel / xpNeeded) * 100))) : 100;

  return {
    level,
    total_xp: totalXp,
    level_floor_xp: floorXp,
    next_level_xp: nextXp,
    xp_in_level: xpInLevel,
    xp_needed: xpNeeded,
    xp_to_next: Math.max(0, nextXp - totalXp),
    progress_percent: progressPercent,
  };
}

export function normalizeTitleFingerprint(title) {
  const normalized = String(title || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

export function computeTaskXp(priority) {
  return XP_RULES.task[priority] ?? XP_RULES.task.medium;
}

export function computeGoalXp(priority) {
  return XP_RULES.goal.complete[priority] ?? XP_RULES.goal.complete.medium;
}

export function computeProjectXp(priority) {
  return XP_RULES.project.complete[priority] ?? XP_RULES.project.complete.medium;
}

export function computeFocusXp(actualSeconds) {
  const seconds = Math.max(0, Math.floor(Number(actualSeconds) || 0));
  if (seconds < XP_RULES.focus.minSeconds) return 0;
  const extraBlocks = Math.floor(Math.max(0, seconds - XP_RULES.focus.minSeconds) / 900);
  return Math.min(XP_RULES.focus.maxPerSession, XP_RULES.focus.baseXp + extraBlocks * XP_RULES.focus.bonusPer15Min);
}

/**
 * Detects whether checking in `habit` on `logDate` is a comeback after missing a scheduled day.
 * Only applies to daily/days-of-week habits (weekly habits don't have missed individual days).
 */
export function detectHabitComeback(habit, existingLogDates, logDate) {
  if (!habit || habit.frequency === 'weekly' || !isDateString(logDate)) {
    return { isComeback: false, missedDate: null };
  }
  const completed = new Set(existingLogDates.filter((d) => isDateString(d) && d < logDate));
  // A comeback requires having previously practiced the habit before missing a scheduled day.
  if (completed.size === 0) {
    return { isComeback: false, missedDate: null };
  }
  const createdDate = habit.created_local_date && isDateString(habit.created_local_date)
    ? habit.created_local_date
    : null;

  const searchFloor = createdDate
    ? (createdDate > addDays(logDate, -14) ? createdDate : addDays(logDate, -14))
    : addDays(logDate, -14);

  let lastScheduled = null;
  for (let date = addDays(logDate, -1); date >= searchFloor; date = addDays(date, -1)) {
    if (!isHabitScheduled(habit, date)) continue;
    lastScheduled = date;
    break;
  }

  if (!lastScheduled) return { isComeback: false, missedDate: null };
  if (completed.has(lastScheduled)) return { isComeback: false, missedDate: null };

  return { isComeback: true, missedDate: lastScheduled };
}

/**
 * Detects whether a habit's current streak ending at `logDate` was rebuilt after an earlier break.
 * Returns { rebuilt: boolean, currentStreak: number, hadEarlierCompletion: boolean }.
 */
export function detectStreakRebuilt(habit, logDatesWithCurrent, logDate) {
  if (!habit || habit.frequency === 'weekly' || !isDateString(logDate)) {
    return { rebuilt: false, currentStreak: 0, hadEarlierCompletion: false };
  }
  const sorted = [...new Set(logDatesWithCurrent)].filter(isDateString).sort();
  const completed = new Set(sorted);
  if (!completed.has(logDate)) return { rebuilt: false, currentStreak: 0, hadEarlierCompletion: false };

  const createdDate = habit.created_local_date && isDateString(habit.created_local_date)
    ? habit.created_local_date
    : sorted[0];

  // Walk backwards counting the active streak ending at logDate.
  let currentStreak = 0;
  let streakStart = logDate;
  let cursor = logDate;
  while (cursor >= createdDate) {
    if (isHabitScheduled(habit, cursor)) {
      if (!completed.has(cursor)) break;
      currentStreak++;
      streakStart = cursor;
    }
    cursor = addDays(cursor, -1);
  }

  // `cursor` is either before `createdDate` or the exact missed scheduled day that broke the earlier run.
  const hadEarlierCompletion = cursor >= createdDate
    && sorted.some((date) => date < streakStart && date <= addDays(cursor, -1));

  return {
    rebuilt: hadEarlierCompletion && currentStreak >= 1,
    currentStreak,
    streakStart,
    hadEarlierCompletion,
  };
}

export function buildAchievementView(def, unlockedRow, metrics) {
  const current = Math.max(0, Number(metrics?.[def.metric] || 0));
  const target = Number(def.target || 1);
  const unlocked = Boolean(unlockedRow);
  const progressPercent = unlocked
    ? 100
    : Math.min(100, Math.max(0, Math.round((current / target) * 100)));

  return {
    key: def.key,
    category: def.category,
    title: def.title,
    description: def.description,
    tier: def.tier,
    xp_reward: def.xp_reward,
    target,
    progress_current: unlocked ? Math.max(current, target) : Math.min(current, target),
    progress_percent: progressPercent,
    unlocked,
    unlocked_at: unlockedRow?.unlocked_at || null,
  };
}
