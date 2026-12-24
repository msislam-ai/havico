import { pool, query } from '../config/db.js';
import {
  calculateHabitStats,
  createdLocalDate,
  isHabitScheduled,
  localDateInZone,
  weekStart,
} from './habits.js';
import {
  ACHIEVEMENT_MAP,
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
} from './rewardDefinitions.js';

const CATEGORY_COLUMN = {
  tasks: 'xp_from_tasks',
  habits: 'xp_from_habits',
  goals: 'xp_from_goals',
  projects: 'xp_from_projects',
  focus: 'xp_from_focus',
  recovery: 'xp_from_recovery',
  achievements: 'xp_from_achievements',
};

const NOTIFICATION_TYPE_BY_CATEGORY = {
  habits: 'habit',
  tasks_goals: 'task',
  consistency: 'general',
  recovery: 'habit',
};

function emptyRewardResult(profile = null) {
  const levelInfo = levelFromTotalXp(profile?.total_xp ?? 0);
  return {
    xp_awarded: 0,
    total_xp: levelInfo.total_xp,
    level: levelInfo.level,
    previous_level: levelInfo.level,
    leveled_up: false,
    comeback: false,
    newly_unlocked: [],
  };
}

async function ensureRewardProfile(userId, executor = pool) {
  await executor.execute(
    'INSERT IGNORE INTO user_reward_profiles (user_id) VALUES (?)',
    [userId]
  );
  const [rows] = await executor.execute(
    'SELECT * FROM user_reward_profiles WHERE user_id = ? LIMIT 1',
    [userId]
  );
  return rows[0];
}

async function getDailyXpForCategory(userId, category, awardDate, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT COALESCE(SUM(xp_amount), 0) AS total
     FROM xp_events
     WHERE user_id = ? AND category = ? AND award_date = ?`,
    [userId, category, awardDate]
  );
  return Number(rows[0]?.total || 0);
}

async function insertAchievementNotification(userId, def) {
  const type = NOTIFICATION_TYPE_BY_CATEGORY[def.category] || 'general';
  const refKey = `ach:${def.key}`.slice(0, 80);
  try {
    await pool.execute(
      `INSERT IGNORE INTO notifications (user_id, type, title, body, link, ref_key)
       VALUES (?, ?, ?, ?, '/achievements', ?)`,
      [
        userId,
        type,
        `Achievement Unlocked: ${def.title}`,
        `${def.description}${def.xp_reward ? ` (+${def.xp_reward} XP)` : ''}`,
        refKey,
      ]
    );
  } catch (err) {
    console.warn('[rewards] notification insert skipped:', err.message);
  }
}

/**
 * Atomically grants XP strictly once per (user_id, reward_key).
 * Never awards negative XP. Never modifies or removes previously granted XP.
 */
export async function grantXp(userId, {
  rewardKey,
  sourceType,
  sourceId = null,
  titleSnapshot = null,
  xpAmount,
  category = 'general',
  reason,
  awardDate,
  metadata = null,
  dailyCap = null,
  fingerprintKey = null,
}) {
  const amount = Math.floor(Number(xpAmount) || 0);
  if (amount <= 0 || !rewardKey || !awardDate) {
    return { awarded: false, amount: 0, skippedReason: 'invalid_amount' };
  }

  const safeKey = String(rewardKey).slice(0, 160);
  const safeSourceId = sourceId == null ? null : String(sourceId).slice(0, 64);
  const safeTitle = titleSnapshot == null ? null : String(titleSnapshot).slice(0, 255);
  const safeReason = String(reason || 'Reward earned').slice(0, 255);
  const safeCategory = CATEGORY_COLUMN[category] ? category : 'achievements';

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await ensureRewardProfile(userId, conn);

    // Prevent duplicate grant for the same deterministic reward key.
    const [existing] = await conn.execute(
      'SELECT id FROM xp_events WHERE user_id = ? AND reward_key = ? LIMIT 1',
      [userId, safeKey]
    );
    if (existing.length > 0) {
      await conn.rollback();
      return { awarded: false, amount: 0, skippedReason: 'duplicate_key' };
    }

    // Optional anti-farm daily fingerprint check (e.g. delete-and-recreate same task title).
    if (fingerprintKey) {
      const [fpInsert] = await conn.execute(
        'INSERT IGNORE INTO reward_fingerprints (user_id, fp_key, fp_date) VALUES (?, ?, ?)',
        [userId, String(fingerprintKey).slice(0, 128), awardDate]
      );
      if (fpInsert.affectedRows === 0) {
        await conn.rollback();
        return { awarded: false, amount: 0, skippedReason: 'duplicate_fingerprint' };
      }
    }

    // Optional daily cap per category so clicking spam can't inflate levels.
    let finalAmount = amount;
    if (Number.isFinite(dailyCap) && dailyCap > 0) {
      const usedToday = await getDailyXpForCategory(userId, safeCategory, awardDate, conn);
      const remaining = Math.max(0, dailyCap - usedToday);
      if (remaining <= 0) {
        await conn.rollback();
        return { awarded: false, amount: 0, skippedReason: 'daily_cap' };
      }
      finalAmount = Math.min(finalAmount, remaining);
    }

    const [insertResult] = await conn.execute(
      `INSERT IGNORE INTO xp_events
         (user_id, reward_key, source_type, source_id, title_snapshot, xp_amount, category, reason, award_date, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        safeKey,
        String(sourceType || 'general').slice(0, 40),
        safeSourceId,
        safeTitle,
        finalAmount,
        safeCategory,
        safeReason,
        awardDate,
        metadata ? JSON.stringify(metadata) : null,
      ]
    );
    if (insertResult.affectedRows === 0) {
      await conn.rollback();
      return { awarded: false, amount: 0, skippedReason: 'duplicate_key' };
    }

    const column = CATEGORY_COLUMN[safeCategory] || 'xp_from_achievements';
    const [profileRows] = await conn.execute(
      'SELECT total_xp, current_level FROM user_reward_profiles WHERE user_id = ? FOR UPDATE',
      [userId]
    );
    const prevTotal = Number(profileRows[0]?.total_xp || 0);
    const prevLevel = Number(profileRows[0]?.current_level || 1);
    const nextTotal = prevTotal + finalAmount;
    const nextLevel = levelFromTotalXp(nextTotal).level;

    await conn.execute(
      `UPDATE user_reward_profiles
       SET total_xp = ?, current_level = ?, \`${column}\` = \`${column}\` + ?
       WHERE user_id = ?`,
      [nextTotal, nextLevel, finalAmount, userId]
    );

    await conn.commit();
    return {
      awarded: true,
      amount: finalAmount,
      previousTotal: prevTotal,
      totalXp: nextTotal,
      previousLevel: prevLevel,
      level: nextLevel,
      leveledUp: nextLevel > prevLevel,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function incrementProfileCounter(userId, counterColumn) {
  const allowed = new Set([
    'comebacks_count',
    'rebuilt_streaks_count',
    'daily_plans_completed_count',
  ]);
  if (!allowed.has(counterColumn)) return;
  await ensureRewardProfile(userId);
  await pool.execute(
    `UPDATE user_reward_profiles SET \`${counterColumn}\` = \`${counterColumn}\` + 1 WHERE user_id = ?`,
    [userId]
  );
}

/**
 * Unlocks an achievement permanently (idempotent via UNIQUE(user_id, achievement_key)),
 * grants its bonus XP once, and emits an in-app notification.
 */
export async function unlockAchievement(userId, achievementKey, awardDate, progressSnapshot = null) {
  const def = ACHIEVEMENT_MAP.get(achievementKey);
  if (!def) return null;

  const [result] = await pool.execute(
    `INSERT IGNORE INTO user_achievements
       (user_id, achievement_key, category, title, description, xp_reward, tier, progress_snapshot)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      def.key,
      def.category,
      def.title,
      def.description,
      def.xp_reward,
      def.tier,
      progressSnapshot ? JSON.stringify(progressSnapshot) : null,
    ]
  );
  if (result.affectedRows === 0) return null;

  let xpGrant = { awarded: false, amount: 0 };
  if (def.xp_reward > 0) {
    xpGrant = await grantXp(userId, {
      rewardKey: `achievement:${def.key}`,
      sourceType: 'achievement',
      sourceId: def.key,
      titleSnapshot: def.title,
      xpAmount: def.xp_reward,
      category: 'achievements',
      reason: `Achievement unlocked: ${def.title}`,
      awardDate,
      metadata: progressSnapshot,
    });
  }

  await insertAchievementNotification(userId, def);
  return {
    key: def.key,
    category: def.category,
    title: def.title,
    description: def.description,
    tier: def.tier,
    xp_reward: xpGrant.amount || def.xp_reward,
  };
}

async function finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked, extra = {}) {
  const profile = await ensureRewardProfile(userId);
  const levelInfo = levelFromTotalXp(profile.total_xp);
  return {
    xp_awarded: xpAwarded,
    total_xp: levelInfo.total_xp,
    level: levelInfo.level,
    previous_level: initialLevel,
    leveled_up: levelInfo.level > initialLevel,
    comeback: Boolean(extra.comeback),
    newly_unlocked: newlyUnlocked,
  };
}

async function checkDailyPlanCompletion(userId, today) {
  const [taskRows] = await query(
    `SELECT COUNT(*) AS planned, COALESCE(SUM(status = 'completed'), 0) AS completed
     FROM tasks WHERE user_id = ? AND due_date = ?`,
    [userId, today]
  );
  const tasksPlanned = Number(taskRows?.planned || 0);
  const tasksCompleted = Number(taskRows?.completed || 0);
  if (tasksPlanned === 0 || tasksCompleted < tasksPlanned) return { unlocked: [], xp: 0 };

  const habits = await query(
    `SELECT id, frequency, days_of_week FROM habits WHERE user_id = ? AND archived = 0 AND frequency <> 'weekly'`,
    [userId]
  );
  const scheduledHabits = habits.filter((h) => isHabitScheduled(h, today));
  if (scheduledHabits.length > 0) {
    const logs = await query(
      `SELECT habit_id FROM habit_logs WHERE user_id = ? AND log_date = ?`,
      [userId, today]
    );
    const doneIds = new Set(logs.map((l) => String(l.habit_id)));
    if (!scheduledHabits.every((h) => doneIds.has(String(h.id)))) {
      return { unlocked: [], xp: 0 };
    }
  }

  const bonus = await grantXp(userId, {
    rewardKey: `daily_plan_done:${today}`,
    sourceType: 'daily_plan',
    sourceId: today,
    titleSnapshot: `Daily plan completed (${today})`,
    xpAmount: 30,
    category: 'tasks',
    reason: 'Completed all planned tasks and habits for the day',
    awardDate: today,
    dailyCap: XP_RULES.task.dailyCap + 30,
  });
  const unlocked = [];
  let xp = bonus.amount || 0;
  if (bonus.awarded) {
    await incrementProfileCounter(userId, 'daily_plans_completed_count');
  }
  const [countRow] = await query(
    `SELECT COUNT(*) AS total FROM xp_events WHERE user_id = ? AND source_type = 'daily_plan'`,
    [userId]
  );
  const daysDone = Number(countRow?.total || 0);
  if (daysDone >= 3) {
    const a = await unlockAchievement(userId, 'daily_plan_consistent_3', today, { days: daysDone });
    if (a) { unlocked.push(a); xp += a.xp_reward; }
  }
  if (daysDone >= 7) {
    const a = await unlockAchievement(userId, 'daily_plan_consistent_7', today, { days: daysDone });
    if (a) { unlocked.push(a); xp += a.xp_reward; }
  }
  return { unlocked, xp };
}

export async function processTaskCompletionReward(userId, timeZone, task) {
  if (!task || task.status !== 'completed') return emptyRewardResult();
  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);
  const titleFp = normalizeTitleFingerprint(task.title);

  const grant = await grantXp(userId, {
    rewardKey: `task_complete:${task.id}`,
    sourceType: 'task',
    sourceId: task.id,
    titleSnapshot: task.title,
    xpAmount: computeTaskXp(task.priority),
    category: 'tasks',
    reason: `Completed ${task.priority || 'medium'} task`,
    awardDate: today,
    metadata: { priority: task.priority },
    dailyCap: XP_RULES.task.dailyCap,
    fingerprintKey: `task_fp:${today}:${titleFp}`,
  });

  let xpAwarded = grant.amount || 0;
  const newlyUnlocked = [];

  if (grant.awarded) {
    const [totals] = await query(
      `SELECT
         COUNT(*) AS total_tasks,
         COALESCE(SUM(award_date = ?), 0) AS today_tasks
       FROM xp_events
       WHERE user_id = ? AND source_type = 'task'`,
      [today, userId]
    );
    const totalTasks = Number(totals?.total_tasks || 0);
    const todayTasks = Number(totals?.today_tasks || 0);

    if (totalTasks >= 1) {
      const a = await unlockAchievement(userId, 'first_task', today, { total_tasks: totalTasks });
      if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
    }
    if (todayTasks >= 5) {
      const a = await unlockAchievement(userId, 'tasks_5_in_day', today, { date: today, count: todayTasks });
      if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
    }
    if (totalTasks >= 25) {
      const a = await unlockAchievement(userId, 'tasks_total_25', today, { total_tasks: totalTasks });
      if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
    }
  }

  const dailyPlan = await checkDailyPlanCompletion(userId, today);
  newlyUnlocked.push(...dailyPlan.unlocked);
  xpAwarded += dailyPlan.xp;

  return finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked);
}

export async function processHabitCheckInReward(userId, timeZone, habit, logDate) {
  if (!habit) return emptyRewardResult();
  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);
  const awardDate = logDate || today;

  const publicHabit = {
    ...habit,
    id: String(habit.id),
    days_of_week: Number(habit.days_of_week || 0),
    created_local_date: createdLocalDate(habit.created_at, timeZone),
  };

  const logs = await query(
    'SELECT log_date FROM habit_logs WHERE user_id = ? AND habit_id = ? ORDER BY log_date',
    [userId, habit.id]
  );
  const logDates = logs.map((row) => row.log_date);
  const existingBefore = logDates.filter((d) => d !== logDate);
  const comebackInfo = detectHabitComeback(publicHabit, existingBefore, logDate);

  const grant = await grantXp(userId, {
    rewardKey: `habit_checkin:${habit.id}:${logDate}`,
    sourceType: 'habit',
    sourceId: habit.id,
    titleSnapshot: habit.name,
    xpAmount: XP_RULES.habit.checkin,
    category: 'habits',
    reason: `Checked in: ${habit.name}`,
    awardDate,
    metadata: { log_date: logDate },
    dailyCap: XP_RULES.habit.dailyCap,
  });

  let xpAwarded = grant.amount || 0;
  const newlyUnlocked = [];
  let isComeback = false;

  if (grant.awarded) {
    // Recovery comeback bonus (never subtracts XP when missed!)
    if (comebackInfo.isComeback) {
      const comebackGrant = await grantXp(userId, {
        rewardKey: `habit_comeback:${habit.id}:${logDate}`,
        sourceType: 'habit_comeback',
        sourceId: habit.id,
        titleSnapshot: habit.name,
        xpAmount: XP_RULES.habit.comebackBonus,
        category: 'recovery',
        reason: `Comeback after missing ${comebackInfo.missedDate}`,
        awardDate,
        metadata: { log_date: logDate, missed_date: comebackInfo.missedDate },
        dailyCap: XP_RULES.recovery.dailyCap,
      });
      if (comebackGrant.awarded) {
        isComeback = true;
        xpAwarded += comebackGrant.amount;
        await incrementProfileCounter(userId, 'comebacks_count');
        const [cbRow] = await query(
          'SELECT comebacks_count FROM user_reward_profiles WHERE user_id = ? LIMIT 1',
          [userId]
        );
        const cbCount = Number(cbRow?.comebacks_count || 0);
        if (cbCount >= 1) {
          const a = await unlockAchievement(userId, 'first_comeback', awardDate, { comebacks: cbCount });
          if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
        }
        if (cbCount >= 3) {
          const a = await unlockAchievement(userId, 'comeback_3', awardDate, { comebacks: cbCount });
          if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
        }
      }
    }

    const [prefs] = await query(
      'SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1',
      [userId]
    );
    const weekStartsOn = Number(prefs?.week_starts_on ?? 6);
    const stats = calculateHabitStats(publicHabit, logDates, logDate, weekStartsOn);

    // First habit achievement
    const aFirst = await unlockAchievement(userId, 'first_habit', awardDate, { habit: habit.name });
    if (aFirst) { newlyUnlocked.push(aFirst); xpAwarded += aFirst.xp_reward; }

    // Streak milestones
    const bestStreak = Math.max(Number(stats.current_streak || 0), Number(stats.longest_streak || 0));
    const streakTargets = [
      [3, 'habit_streak_3'],
      [7, 'habit_streak_7'],
      [30, 'habit_streak_30'],
      [100, 'habit_streak_100'],
    ];
    for (const [target, key] of streakTargets) {
      if (bestStreak >= target) {
        const a = await unlockAchievement(userId, key, awardDate, { habit: habit.name, streak: bestStreak });
        if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
      }
    }

    // Weekly routine target kept
    if (publicHabit.frequency === 'weekly' && Number(stats.current_week_completed || 0) >= Number(publicHabit.weekly_target || 1)) {
      const wk = weekStart(logDate, weekStartsOn);
      const a = await unlockAchievement(userId, 'weekly_routine_kept', awardDate, { habit: habit.name, week: wk });
      if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
    }

    // Rebuilt broken streak detection (deduped per habit + rebuilt streak start date)
    const rebuild = detectStreakRebuilt(publicHabit, logDates, logDate);
    if (rebuild.rebuilt && rebuild.currentStreak >= 3) {
      const fpKey = `rebuild_fp:${habit.id}:${rebuild.streakStart}`;
      const [fpRes] = await pool.execute(
        'INSERT IGNORE INTO reward_fingerprints (user_id, fp_key, fp_date) VALUES (?, ?, ?)',
        [userId, fpKey, awardDate]
      );
      if (fpRes.affectedRows === 1) {
        await incrementProfileCounter(userId, 'rebuilt_streaks_count');
      }
      const a3 = await unlockAchievement(userId, 'streak_rebuilt_3', awardDate, {
        habit: habit.name,
        streak: rebuild.currentStreak,
      });
      if (a3) { newlyUnlocked.push(a3); xpAwarded += a3.xp_reward; }
      if (rebuild.currentStreak >= 7) {
        const a7 = await unlockAchievement(userId, 'streak_rebuilt_7', awardDate, {
          habit: habit.name,
          streak: rebuild.currentStreak,
        });
        if (a7) { newlyUnlocked.push(a7); xpAwarded += a7.xp_reward; }
      }
    }

    // Check if ALL scheduled habits for `logDate` are completed
    const activeHabits = await query(
      `SELECT id, frequency, days_of_week FROM habits WHERE user_id = ? AND archived = 0 AND frequency <> 'weekly'`,
      [userId]
    );
    const scheduled = activeHabits.filter((h) => isHabitScheduled(h, logDate));
    if (scheduled.length > 0) {
      const dayLogs = await query(
        'SELECT habit_id FROM habit_logs WHERE user_id = ? AND log_date = ?',
        [userId, logDate]
      );
      const doneSet = new Set(dayLogs.map((l) => String(l.habit_id)));
      if (scheduled.every((h) => doneSet.has(String(h.id)))) {
        const allDoneGrant = await grantXp(userId, {
          rewardKey: `habit_all_done:${logDate}`,
          sourceType: 'habit_all_done',
          sourceId: logDate,
          titleSnapshot: `All habits completed (${logDate})`,
          xpAmount: XP_RULES.habit.allDoneDay,
          category: 'habits',
          reason: `Completed all ${scheduled.length} planned habits`,
          awardDate,
          metadata: { count: scheduled.length },
          dailyCap: XP_RULES.habit.dailyCap + XP_RULES.habit.allDoneDay,
        });
        if (allDoneGrant.awarded) {
          xpAwarded += allDoneGrant.amount;
        }
        const [allDoneCount] = await query(
          `SELECT COUNT(*) AS total FROM xp_events WHERE user_id = ? AND source_type = 'habit_all_done'`,
          [userId]
        );
        const daysAllDone = Number(allDoneCount?.total || 0);
        if (daysAllDone >= 1) {
          const a = await unlockAchievement(userId, 'habits_all_done_1', awardDate, { days: daysAllDone });
          if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
        }
        if (daysAllDone >= 7) {
          const a = await unlockAchievement(userId, 'habits_all_done_7', awardDate, { days: daysAllDone });
          if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
        }
      }
    }
  }

  const dailyPlan = await checkDailyPlanCompletion(userId, today);
  newlyUnlocked.push(...dailyPlan.unlocked);
  xpAwarded += dailyPlan.xp;

  return finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked, { comeback: isComeback });
}

export async function processGoalCompletionReward(userId, timeZone, goal) {
  if (!goal || goal.status !== 'completed') return emptyRewardResult();
  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);

  const grant = await grantXp(userId, {
    rewardKey: `goal_complete:${goal.id}`,
    sourceType: 'goal',
    sourceId: goal.id,
    titleSnapshot: goal.title,
    xpAmount: computeGoalXp(goal.priority),
    category: 'goals',
    reason: `Completed goal: ${goal.title}`,
    awardDate: today,
    metadata: { priority: goal.priority, goal_type: goal.goal_type },
  });

  let xpAwarded = grant.amount || 0;
  const newlyUnlocked = [];

  if (grant.awarded) {
    const aGoal = await unlockAchievement(userId, 'first_goal', today, { goal: goal.title });
    if (aGoal) { newlyUnlocked.push(aGoal); xpAwarded += aGoal.xp_reward; }

    if (goal.priority === 'high' || goal.priority === 'urgent') {
      const aImp = await unlockAchievement(userId, 'first_important_goal', today, {
        goal: goal.title,
        priority: goal.priority,
      });
      if (aImp) { newlyUnlocked.push(aImp); xpAwarded += aImp.xp_reward; }
    }
  }

  return finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked);
}

export async function processGoalMilestoneReward(userId, timeZone, goal, milestone) {
  if (!milestone || !milestone.completed) return emptyRewardResult();
  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);

  const grant = await grantXp(userId, {
    rewardKey: `goal_milestone:${milestone.id}`,
    sourceType: 'goal_milestone',
    sourceId: milestone.id,
    titleSnapshot: `${goal?.title ? `${goal.title}: ` : ''}${milestone.title}`,
    xpAmount: XP_RULES.goal.milestone,
    category: 'goals',
    reason: 'Completed a goal milestone',
    awardDate: today,
  });

  return finalizeRewardSummary(userId, initialLevel, grant.amount || 0, []);
}

export async function processProjectCompletionReward(userId, timeZone, project) {
  if (!project || project.status !== 'completed') return emptyRewardResult();
  // Require meaningful work: at least 1 completed task in the project.
  const completedTasks = Number(project.completed_tasks || 0);
  if (completedTasks < 1) return emptyRewardResult();

  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);

  const grant = await grantXp(userId, {
    rewardKey: `project_complete:${project.id}`,
    sourceType: 'project',
    sourceId: project.id,
    titleSnapshot: project.name,
    xpAmount: computeProjectXp(project.priority),
    category: 'projects',
    reason: `Finished project: ${project.name}`,
    awardDate: today,
    metadata: { priority: project.priority, completed_tasks: completedTasks },
  });

  let xpAwarded = grant.amount || 0;
  const newlyUnlocked = [];

  if (grant.awarded) {
    const aProj = await unlockAchievement(userId, 'first_project', today, {
      project: project.name,
      completed_tasks: completedTasks,
    });
    if (aProj) { newlyUnlocked.push(aProj); xpAwarded += aProj.xp_reward; }
  }

  return finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked);
}

export async function processFocusSessionReward(userId, timeZone, session) {
  if (!session || session.mode !== 'focus' || session.status !== 'completed') {
    return emptyRewardResult();
  }
  const xpAmount = computeFocusXp(session.actual_seconds);
  if (xpAmount <= 0) return emptyRewardResult();

  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);

  const grant = await grantXp(userId, {
    rewardKey: `focus_session:${session.id}`,
    sourceType: 'focus',
    sourceId: session.id,
    titleSnapshot: session.title || 'Focus session',
    xpAmount,
    category: 'focus',
    reason: `Completed ${Math.round(Number(session.actual_seconds) / 60)}m focus session`,
    awardDate: today,
    metadata: { actual_seconds: Number(session.actual_seconds) },
    dailyCap: XP_RULES.focus.dailyCap,
  });

  let xpAwarded = grant.amount || 0;
  const newlyUnlocked = [];

  if (grant.awarded) {
    const [focusRow] = await query(
      `SELECT COUNT(*) AS total FROM xp_events WHERE user_id = ? AND source_type = 'focus'`,
      [userId]
    );
    const totalFocus = Number(focusRow?.total || 0);
    if (totalFocus >= 5) {
      const a = await unlockAchievement(userId, 'focus_milestone_5', today, { focus_sessions: totalFocus });
      if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
    }
  }

  return finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked);
}

export async function processRecoveryReward(userId, timeZone, eventType, payload = {}) {
  const profileBefore = await ensureRewardProfile(userId);
  const initialLevel = levelFromTotalXp(profileBefore.total_xp).level;
  const today = localDateInZone(new Date(), timeZone);
  const awardDate = payload.logDate || today;

  let xpAwarded = 0;
  const newlyUnlocked = [];

  if (eventType === 'checkin' && payload.attemptId && payload.logDate) {
    const grant = await grantXp(userId, {
      rewardKey: `recovery_checkin:${payload.attemptId}:${payload.logDate}`,
      sourceType: 'recovery_checkin',
      sourceId: payload.challengeId || payload.attemptId,
      titleSnapshot: payload.title || 'Recovery check-in',
      xpAmount: XP_RULES.recovery.checkin,
      category: 'recovery',
      reason: `Recovery check-in (${payload.logDate})`,
      awardDate,
      dailyCap: XP_RULES.recovery.dailyCap,
    });
    if (grant.awarded) {
      xpAwarded += grant.amount;
      const [dayRow] = await query(
        `SELECT COUNT(DISTINCT log_date) AS days
         FROM recovery_logs
         WHERE user_id = ? AND attempt_id = ? AND type = 'checkin'`,
        [userId, payload.attemptId]
      );
      const days = Number(dayRow?.days || 0);
      if (days >= 7) {
        const a = await unlockAchievement(userId, 'recovery_day_7', awardDate, { days });
        if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
      }
      if (days >= 30) {
        const a = await unlockAchievement(userId, 'recovery_day_30', awardDate, { days });
        if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
      }
    }
  } else if (eventType === 'complete' && payload.challengeId) {
    const grant = await grantXp(userId, {
      rewardKey: `recovery_complete:${payload.attemptId || payload.challengeId}`,
      sourceType: 'recovery_complete',
      sourceId: payload.challengeId,
      titleSnapshot: payload.title || 'Recovery challenge',
      xpAmount: XP_RULES.recovery.complete,
      category: 'recovery',
      reason: `Completed recovery challenge: ${payload.title || 'Challenge'}`,
      awardDate: today,
    });
    if (grant.awarded) {
      xpAwarded += grant.amount;
      const a = await unlockAchievement(userId, 'recovery_challenge_complete', today, {
        challenge: payload.title || 'Recovery challenge',
      });
      if (a) { newlyUnlocked.push(a); xpAwarded += a.xp_reward; }
    }
  }

  return finalizeRewardSummary(userId, initialLevel, xpAwarded, newlyUnlocked);
}

async function computeLiveMetrics(userId, timeZone, profile) {
  const today = localDateInZone(new Date(), timeZone);
  const [
    [xpCounts],
    [maxDayRow],
    [recoveryDaysRow],
    [prefs],
    habits,
    habitLogs,
  ] = await Promise.all([
    query(
      `SELECT
         COALESCE(SUM(source_type = 'task'), 0) AS tasks_completed,
         COALESCE(SUM(source_type = 'habit'), 0) AS habits_completed,
         COALESCE(SUM(source_type = 'habit_all_done'), 0) AS all_habits_days,
         COALESCE(SUM(source_type = 'goal'), 0) AS goals_completed,
         COALESCE(SUM(source_type = 'project'), 0) AS projects_completed,
         COALESCE(SUM(source_type = 'focus'), 0) AS focus_sessions_rewarded,
         COALESCE(SUM(source_type = 'daily_plan'), 0) AS daily_plans_completed,
         COALESCE(SUM(source_type = 'recovery_complete'), 0) AS recovery_challenges_completed
       FROM xp_events WHERE user_id = ?`,
      [userId]
    ),
    query(
      `SELECT COALESCE(MAX(cnt), 0) AS max_day
       FROM (
         SELECT COUNT(*) AS cnt FROM xp_events
         WHERE user_id = ? AND source_type = 'task'
         GROUP BY award_date
       ) t`,
      [userId]
    ),
    query(
      `SELECT COALESCE(MAX(days), 0) AS max_days
       FROM (
         SELECT COUNT(DISTINCT log_date) AS days FROM recovery_logs
         WHERE user_id = ? AND type = 'checkin'
         GROUP BY attempt_id
       ) r`,
      [userId]
    ),
    query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [userId]),
    query('SELECT * FROM habits WHERE user_id = ? AND archived = 0', [userId]),
    query('SELECT habit_id, log_date FROM habit_logs WHERE user_id = ?', [userId]),
  ]);

  const weekStartsOn = Number(prefs?.week_starts_on ?? 6);
  const logsByHabit = new Map();
  for (const row of habitLogs) {
    const id = String(row.habit_id);
    if (!logsByHabit.has(id)) logsByHabit.set(id, []);
    logsByHabit.get(id).push(row.log_date);
  }

  let bestHabitStreak = 0;
  let weeklyTargetsMet = 0;
  for (const habit of habits) {
    const pub = {
      ...habit,
      id: String(habit.id),
      days_of_week: Number(habit.days_of_week || 0),
      created_local_date: createdLocalDate(habit.created_at, timeZone),
    };
    const dates = logsByHabit.get(String(habit.id)) || [];
    const stats = calculateHabitStats(pub, dates, today, weekStartsOn);
    bestHabitStreak = Math.max(bestHabitStreak, Number(stats.longest_streak || 0), Number(stats.current_streak || 0));
    if (habit.frequency === 'weekly' && Number(stats.current_week_completed || 0) >= Number(habit.weekly_target || 1)) {
      weeklyTargetsMet++;
    }
  }

  // Important goals completed (read from permanent xp_events metadata so deleting goal keeps metric!)
  const goalMetaRows = await query(
    `SELECT metadata FROM xp_events WHERE user_id = ? AND source_type = 'goal'`,
    [userId]
  );
  let importantGoalsCompleted = 0;
  for (const row of goalMetaRows) {
    const meta = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    if (meta?.priority === 'high' || meta?.priority === 'urgent') importantGoalsCompleted++;
  }

  // Check rebuilt streaks from unlocked/profile history + current streak
  const rebuiltRows = await query(
    `SELECT achievement_key FROM user_achievements WHERE user_id = ? AND achievement_key IN ('streak_rebuilt_3', 'streak_rebuilt_7')`,
    [userId]
  );
  let rebuiltStreakMax = 0;
  for (const row of rebuiltRows) {
    if (row.achievement_key === 'streak_rebuilt_7') rebuiltStreakMax = Math.max(rebuiltStreakMax, 7);
    else if (row.achievement_key === 'streak_rebuilt_3') rebuiltStreakMax = Math.max(rebuiltStreakMax, 3);
  }

  return {
    tasks_completed: Number(xpCounts?.tasks_completed || 0),
    max_tasks_in_day: Number(maxDayRow?.max_day || 0),
    habits_completed: Number(xpCounts?.habits_completed || 0),
    all_habits_days: Number(xpCounts?.all_habits_days || 0),
    goals_completed: Number(xpCounts?.goals_completed || 0),
    important_goals_completed: importantGoalsCompleted,
    projects_completed: Number(xpCounts?.projects_completed || 0),
    focus_sessions_rewarded: Number(xpCounts?.focus_sessions_rewarded || 0),
    daily_plans_completed: Number(xpCounts?.daily_plans_completed || profile?.daily_plans_completed_count || 0),
    weekly_targets_met: weeklyTargetsMet,
    best_habit_streak: bestHabitStreak,
    comebacks_count: Number(profile?.comebacks_count || 0),
    rebuilt_streak_max: rebuiltStreakMax,
    recovery_attempt_days: Number(recoveryDaysRow?.max_days || 0),
    recovery_challenges_completed: Number(xpCounts?.recovery_challenges_completed || 0),
  };
}

export async function getRewardsOverview(userId, timeZone) {
  const profile = await ensureRewardProfile(userId);
  const levelInfo = levelFromTotalXp(profile.total_xp);
  const [unlockedRows, recentEvents, metrics] = await Promise.all([
    query(
      `SELECT achievement_key, category, title, description, xp_reward, tier, progress_snapshot, unlocked_at
       FROM user_achievements
       WHERE user_id = ?
       ORDER BY unlocked_at DESC, id DESC`,
      [userId]
    ),
    query(
      `SELECT id, source_type, title_snapshot, xp_amount, category, reason, award_date, created_at
       FROM xp_events
       WHERE user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 25`,
      [userId]
    ),
    computeLiveMetrics(userId, timeZone, profile),
  ]);

  const unlockedMap = new Map(unlockedRows.map((row) => [row.achievement_key, row]));
  const allAchievements = ACHIEVEMENTS.map((def) =>
    buildAchievementView(def, unlockedMap.get(def.key), metrics)
  );
  const unlocked = allAchievements
    .filter((a) => a.unlocked)
    .sort((a, b) => String(b.unlocked_at || '').localeCompare(String(a.unlocked_at || '')));
  const upcoming = allAchievements
    .filter((a) => !a.unlocked)
    .sort((a, b) => b.progress_percent - a.progress_percent || a.xp_reward - b.xp_reward);

  return {
    profile: {
      ...levelInfo,
      breakdown: {
        tasks: Number(profile.xp_from_tasks || 0),
        habits: Number(profile.xp_from_habits || 0),
        goals: Number(profile.xp_from_goals || 0),
        projects: Number(profile.xp_from_projects || 0),
        focus: Number(profile.xp_from_focus || 0),
        recovery: Number(profile.xp_from_recovery || 0),
        achievements: Number(profile.xp_from_achievements || 0),
      },
      recovery: {
        comebacks_count: Number(profile.comebacks_count || 0),
        rebuilt_streaks_count: Number(profile.rebuilt_streaks_count || 0),
        best_recovery_days: Number(metrics.recovery_attempt_days || 0),
      },
      daily_plans_completed_count: Number(metrics.daily_plans_completed || 0),
    },
    summary: {
      unlocked_count: unlocked.length,
      total_count: allAchievements.length,
      completion_percent: allAchievements.length
        ? Math.round((unlocked.length / allAchievements.length) * 100)
        : 0,
      best_habit_streak: metrics.best_habit_streak,
    },
    achievements: allAchievements,
    unlocked_achievements: unlocked,
    upcoming_milestones: upcoming.slice(0, 6),
    recent_xp_events: recentEvents.map((row) => ({
      ...row,
      id: String(row.id),
      xp_amount: Number(row.xp_amount || 0),
    })),
    rules: {
      task_daily_cap: XP_RULES.task.dailyCap,
      habit_daily_cap: XP_RULES.habit.dailyCap,
      focus_min_minutes: Math.round(XP_RULES.focus.minSeconds / 60),
    },
  };
}

export async function getRewardHistory(userId, limit = 30) {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 30)));
  const rows = await query(
    `SELECT id, source_type, title_snapshot, xp_amount, category, reason, award_date, created_at
     FROM xp_events
     WHERE user_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT ${safeLimit}`,
    [userId]
  );
  return rows.map((row) => ({
    ...row,
    id: String(row.id),
    xp_amount: Number(row.xp_amount || 0),
  }));
}
