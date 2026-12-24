import { pool, query } from '../config/db.js';
import { addDays, createdLocalDate, isHabitScheduled, localDateInZone } from './habits.js';
import { localDateRangeUtc } from './scheduler.js';

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function roundInt(value) {
  return Math.round(num(value));
}

function round2(value) {
  return Math.round(num(value) * 100) / 100;
}

function formatDateKey(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/**
 * Pure calculation of daily progress percentage and productivity score.
 * Weights normalize across whichever domains were actually active/planned on that day.
 */
export function computeDailyProgressMetrics(raw) {
  const tasksPlanned = Math.max(0, num(raw.tasks_planned));
  const tasksCompleted = Math.max(0, num(raw.tasks_completed));
  const tasksOverdue = Math.max(0, num(raw.tasks_overdue));
  const habitsScheduled = Math.max(0, num(raw.habits_scheduled));
  const habitsCompleted = Math.max(0, num(raw.habits_completed));
  const habitsMissed = Math.max(0, num(raw.habits_missed));
  const focusPlannedSeconds = Math.max(0, num(raw.focus_planned_seconds));
  const focusActualSeconds = Math.max(0, num(raw.focus_actual_seconds));

  const components = [];
  if (tasksPlanned > 0) {
    components.push({
      weight: 40,
      ratio: clamp(tasksCompleted / tasksPlanned, 0, 1),
    });
  } else if (tasksCompleted > 0) {
    components.push({ weight: 25, ratio: 1 });
  }

  if (habitsScheduled > 0) {
    components.push({
      weight: 35,
      ratio: clamp(habitsCompleted / habitsScheduled, 0, 1),
    });
  } else if (habitsCompleted > 0) {
    components.push({ weight: 20, ratio: 1 });
  }

  if (focusPlannedSeconds > 0) {
    components.push({
      weight: 25,
      ratio: clamp(focusActualSeconds / focusPlannedSeconds, 0, 1),
    });
  } else if (focusActualSeconds > 0) {
    components.push({ weight: 15, ratio: 1 });
  }

  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  const dailyProgressPercent = totalWeight > 0
    ? clamp(Math.round((components.reduce((sum, c) => sum + c.weight * c.ratio, 0) / totalWeight) * 100))
    : 0;

  let score = dailyProgressPercent;
  if (totalWeight > 0) {
    const overduePenalty = Math.min(15, tasksOverdue * 3);
    const missedPenalty = Math.min(10, habitsMissed * 2);
    score = clamp(Math.round(dailyProgressPercent - overduePenalty - missedPenalty));
  }

  return {
    daily_progress_percent: dailyProgressPercent,
    productivity_score: score,
  };
}

export function normalizeSnapshotRow(row) {
  if (!row) return null;
  const date = formatDateKey(row.snapshot_date ?? row.date);
  return {
    date,
    snapshot_date: date,
    tasks_planned: num(row.tasks_planned),
    tasks_completed: num(row.tasks_completed),
    tasks_overdue: num(row.tasks_overdue),
    habits_scheduled: num(row.habits_scheduled),
    habits_completed: num(row.habits_completed),
    habits_missed: num(row.habits_missed),
    focus_planned_seconds: num(row.focus_planned_seconds),
    focus_actual_seconds: num(row.focus_actual_seconds),
    focus_sessions_completed: num(row.focus_sessions_completed),
    study_planned_minutes: num(row.study_planned_minutes),
    study_actual_seconds: num(row.study_actual_seconds),
    daily_progress_percent: clamp(roundInt(row.daily_progress_percent)),
    productivity_score: clamp(roundInt(row.productivity_score)),
    goals_active_count: num(row.goals_active_count),
    goals_avg_progress: round2(row.goals_avg_progress),
    projects_active_count: num(row.projects_active_count),
    projects_avg_progress: round2(row.projects_avg_progress),
    updated_at: row.updated_at || null,
  };
}

function emptySnapshot(date) {
  return {
    date,
    snapshot_date: date,
    tasks_planned: 0,
    tasks_completed: 0,
    tasks_overdue: 0,
    habits_scheduled: 0,
    habits_completed: 0,
    habits_missed: 0,
    focus_planned_seconds: 0,
    focus_actual_seconds: 0,
    focus_sessions_completed: 0,
    study_planned_minutes: 0,
    study_actual_seconds: 0,
    daily_progress_percent: 0,
    productivity_score: 0,
    goals_active_count: 0,
    goals_avg_progress: 0,
    projects_active_count: 0,
    projects_avg_progress: 0,
    updated_at: null,
  };
}

/**
 * Computes a single local calendar day's metrics directly from the user's current database rows.
 * Only used for today (always live) or to backfill a missing past day without overwriting existing history.
 */
export async function computeDaySnapshot(userId, timeZone, date, executor = pool) {
  const { start: utcStart, end: utcEnd } = localDateRangeUtc(date, date, timeZone);

  const run = async (sql, params) => {
    const [rows] = await executor.execute(sql, params);
    return rows;
  };

  const [
    taskDueRows,
    completedTaskRows,
    overdueTaskRows,
    habitRows,
    habitLogRows,
    focusRows,
    prefRows,
    studyRows,
    goalRows,
    projectRows,
  ] = await Promise.all([
    run(
      `SELECT COUNT(*) AS planned
       FROM tasks
       WHERE user_id = ? AND due_date = ?`,
      [userId, date]
    ),
    run(
      `SELECT COUNT(*) AS completed
       FROM tasks
       WHERE user_id = ? AND status = 'completed'
         AND completed_at >= ? AND completed_at < ?`,
      [userId, utcStart, utcEnd]
    ),
    run(
      `SELECT COUNT(*) AS overdue
       FROM tasks
       WHERE user_id = ? AND due_date < ? AND status <> 'completed'`,
      [userId, date]
    ),
    run(
      `SELECT id, frequency, days_of_week, weekly_target, created_at
       FROM habits
       WHERE user_id = ? AND archived = 0`,
      [userId]
    ),
    run(
      `SELECT habit_id, COUNT(*) AS total
       FROM habit_logs
       WHERE user_id = ? AND log_date = ?
       GROUP BY habit_id`,
      [userId, date]
    ),
    run(
      `SELECT COUNT(*) AS completed_sessions,
              COALESCE(SUM(actual_seconds), 0) AS focus_actual_seconds,
              COALESCE(SUM(CASE WHEN subject_id IS NOT NULL THEN actual_seconds ELSE 0 END), 0) AS study_actual_seconds
       FROM focus_sessions
       WHERE user_id = ? AND mode = 'focus' AND status = 'completed'
         AND started_at >= ? AND started_at < ?`,
      [userId, utcStart, utcEnd]
    ),
    run(
      `SELECT daily_focus_target_min
       FROM user_preferences
       WHERE user_id = ? LIMIT 1`,
      [userId]
    ),
    run(
      `SELECT COALESCE(SUM(planned_min), 0) AS planned_min
       FROM study_sessions
       WHERE user_id = ? AND planned_date = ? AND status <> 'skipped'`,
      [userId, date]
    ),
    run(
      `SELECT COUNT(g.id) AS active_count,
              COALESCE(ROUND(AVG(
                CASE WHEN g.progress_method = 'milestones'
                     THEN CASE WHEN COALESCE(m.total, 0) = 0 THEN 0 ELSE 100 * m.completed / m.total END
                     WHEN g.target_value > 0 THEN LEAST(100, 100 * g.current_value / g.target_value)
                     ELSE 0 END
              ), 2), 0) AS avg_progress
       FROM goals g
       LEFT JOIN (
         SELECT user_id, goal_id, COUNT(*) AS total,
                SUM(completed_at IS NOT NULL) AS completed
         FROM goal_milestones
         WHERE user_id = ?
         GROUP BY user_id, goal_id
       ) m ON m.user_id = g.user_id AND m.goal_id = g.id
       WHERE g.user_id = ? AND g.status = 'active' AND g.archived_at IS NULL`,
      [userId, userId]
    ),
    run(
      `SELECT COUNT(p.id) AS active_count,
              COALESCE(ROUND(AVG(
                CASE WHEN COALESCE(t.total_tasks, 0) = 0 THEN 0
                     ELSE 100 * t.completed_tasks / t.total_tasks END
              ), 2), 0) AS avg_progress
       FROM projects p
       LEFT JOIN (
         SELECT user_id, project_id, COUNT(*) AS total_tasks,
                SUM(status = 'completed') AS completed_tasks
         FROM tasks
         WHERE user_id = ? AND project_id IS NOT NULL
         GROUP BY user_id, project_id
       ) t ON t.user_id = p.user_id AND t.project_id = p.id
       WHERE p.user_id = ? AND p.status IN ('planning', 'active', 'on_hold')`,
      [userId, userId]
    ),
  ]);

  const completedHabitIds = new Set(habitLogRows.map((row) => String(row.habit_id)));
  let habitsScheduled = 0;
  let habitsCompleted = 0;

  for (const habit of habitRows) {
    const createdDate = createdLocalDate(habit.created_at, timeZone);
    if (createdDate && createdDate > date) continue;
    const isWeekly = habit.frequency === 'weekly';
    const scheduled = isWeekly ? false : isHabitScheduled(habit, date);
    if (scheduled) {
      habitsScheduled += 1;
      if (completedHabitIds.has(String(habit.id))) habitsCompleted += 1;
    } else if (isWeekly && completedHabitIds.has(String(habit.id))) {
      // Count completed weekly check-ins toward that day's completed count without inflating daily misses
      habitsCompleted += 1;
    }
  }

  const habitsMissed = Math.max(0, habitsScheduled - Math.min(habitsScheduled, habitsCompleted));
  const focusPlannedSeconds = Math.max(0, num(prefRows[0]?.daily_focus_target_min || 120) * 60);
  const focusActualSeconds = num(focusRows[0]?.focus_actual_seconds);
  const focusSessionsCompleted = num(focusRows[0]?.completed_sessions);
  const studyActualSeconds = num(focusRows[0]?.study_actual_seconds);
  const studyPlannedMinutes = num(studyRows[0]?.planned_min);

  const raw = {
    date,
    snapshot_date: date,
    tasks_planned: num(taskDueRows[0]?.planned),
    tasks_completed: num(completedTaskRows[0]?.completed),
    tasks_overdue: num(overdueTaskRows[0]?.overdue),
    habits_scheduled: habitsScheduled,
    habits_completed: habitsCompleted,
    habits_missed: habitsMissed,
    focus_planned_seconds: focusPlannedSeconds,
    focus_actual_seconds: focusActualSeconds,
    focus_sessions_completed: focusSessionsCompleted,
    study_planned_minutes: studyPlannedMinutes,
    study_actual_seconds: studyActualSeconds,
    goals_active_count: num(goalRows[0]?.active_count),
    goals_avg_progress: round2(goalRows[0]?.avg_progress),
    projects_active_count: num(projectRows[0]?.active_count),
    projects_avg_progress: round2(projectRows[0]?.avg_progress),
  };

  const { daily_progress_percent, productivity_score } = computeDailyProgressMetrics(raw);
  return {
    ...raw,
    daily_progress_percent,
    productivity_score,
  };
}

/**
 * Persists a day's snapshot into `daily_progress_snapshots`.
 * Past dates are IMMUTABLE by default: if a snapshot already exists for `date < today`,
 * it is returned untouched so deleting/editing records later never corrupts historical data.
 */
export async function upsertDailySnapshot(userId, timeZone, date, options = {}) {
  const { forceOverwritePast = false } = options;
  const today = localDateInZone(new Date(), timeZone);
  const isPast = date < today;

  if (isPast && !forceOverwritePast) {
    const existingRows = await query(
      `SELECT * FROM daily_progress_snapshots
       WHERE user_id = ? AND snapshot_date = ? LIMIT 1`,
      [userId, date]
    );
    if (existingRows[0]) {
      return normalizeSnapshotRow(existingRows[0]);
    }
  }

  const snapshot = await computeDaySnapshot(userId, timeZone, date);
  await pool.execute(
    `INSERT INTO daily_progress_snapshots (
       user_id, snapshot_date,
       tasks_planned, tasks_completed, tasks_overdue,
       habits_scheduled, habits_completed, habits_missed,
       focus_planned_seconds, focus_actual_seconds, focus_sessions_completed,
       study_planned_minutes, study_actual_seconds,
       daily_progress_percent, productivity_score,
       goals_active_count, goals_avg_progress,
       projects_active_count, projects_avg_progress
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       tasks_planned = VALUES(tasks_planned),
       tasks_completed = VALUES(tasks_completed),
       tasks_overdue = VALUES(tasks_overdue),
       habits_scheduled = VALUES(habits_scheduled),
       habits_completed = VALUES(habits_completed),
       habits_missed = VALUES(habits_missed),
       focus_planned_seconds = VALUES(focus_planned_seconds),
       focus_actual_seconds = VALUES(focus_actual_seconds),
       focus_sessions_completed = VALUES(focus_sessions_completed),
       study_planned_minutes = VALUES(study_planned_minutes),
       study_actual_seconds = VALUES(study_actual_seconds),
       daily_progress_percent = VALUES(daily_progress_percent),
       productivity_score = VALUES(productivity_score),
       goals_active_count = VALUES(goals_active_count),
       goals_avg_progress = VALUES(goals_avg_progress),
       projects_active_count = VALUES(projects_active_count),
       projects_avg_progress = VALUES(projects_avg_progress)`,
    [
      userId,
      date,
      snapshot.tasks_planned,
      snapshot.tasks_completed,
      snapshot.tasks_overdue,
      snapshot.habits_scheduled,
      snapshot.habits_completed,
      snapshot.habits_missed,
      snapshot.focus_planned_seconds,
      snapshot.focus_actual_seconds,
      snapshot.focus_sessions_completed,
      snapshot.study_planned_minutes,
      snapshot.study_actual_seconds,
      snapshot.daily_progress_percent,
      snapshot.productivity_score,
      snapshot.goals_active_count,
      snapshot.goals_avg_progress,
      snapshot.projects_active_count,
      snapshot.projects_avg_progress,
    ]
  );

  return normalizeSnapshotRow(snapshot);
}

/**
 * Safe mutation hook: refreshes today's persistent snapshot without ever failing the caller's request.
 */
export async function recordUserActivitySnapshot(userId, timeZone = 'UTC') {
  try {
    const today = localDateInZone(new Date(), timeZone);
    return await upsertDailySnapshot(userId, timeZone, today);
  } catch (err) {
    console.warn('[DashboardHistory] Snapshot refresh skipped:', err.message);
    return null;
  }
}

export function summarizeSnapshotSeries(series) {
  const daysTracked = series.length;
  const activeDays = series.filter(
    (d) =>
      d.tasks_planned > 0
      || d.tasks_completed > 0
      || d.habits_scheduled > 0
      || d.habits_completed > 0
      || d.focus_actual_seconds > 0
  );
  const divisor = activeDays.length || 0;
  const tasksPlanned = series.reduce((sum, d) => sum + d.tasks_planned, 0);
  const tasksCompleted = series.reduce((sum, d) => sum + d.tasks_completed, 0);
  const habitsScheduled = series.reduce((sum, d) => sum + d.habits_scheduled, 0);
  const habitsCompleted = series.reduce((sum, d) => sum + d.habits_completed, 0);
  const focusActualSeconds = series.reduce((sum, d) => sum + d.focus_actual_seconds, 0);
  const focusPlannedSeconds = series.reduce((sum, d) => sum + d.focus_planned_seconds, 0);
  const focusSessionsCompleted = series.reduce((sum, d) => sum + d.focus_sessions_completed, 0);
  const studyActualSeconds = series.reduce((sum, d) => sum + d.study_actual_seconds, 0);
  const studyPlannedMinutes = series.reduce((sum, d) => sum + d.study_planned_minutes, 0);

  return {
    from: series[0]?.date || null,
    to: series.at(-1)?.date || null,
    days_total: daysTracked,
    days_active: divisor,
    avg_progress_percent: divisor
      ? Math.round(activeDays.reduce((sum, d) => sum + d.daily_progress_percent, 0) / divisor)
      : 0,
    avg_score: divisor
      ? Math.round(activeDays.reduce((sum, d) => sum + d.productivity_score, 0) / divisor)
      : 0,
    tasks_planned: tasksPlanned,
    tasks_completed: tasksCompleted,
    habits_scheduled: habitsScheduled,
    habits_completed: habitsCompleted,
    habit_consistency_percent: habitsScheduled > 0
      ? clamp(Math.round((Math.min(habitsCompleted, habitsScheduled) / habitsScheduled) * 100))
      : 0,
    focus_planned_seconds: focusPlannedSeconds,
    focus_actual_seconds: focusActualSeconds,
    focus_sessions_completed: focusSessionsCompleted,
    study_planned_minutes: studyPlannedMinutes,
    study_actual_seconds: studyActualSeconds,
    series,
  };
}

/**
 * Loads persistent historical snapshots for a user and computes today vs yesterday deltas
 * plus 7-day (week) and 30-day (month) trend summaries.
 * Existing past snapshots are NEVER overwritten.
 */
export async function getHistoricalProgress(userId, timeZone = 'UTC', { days = 30 } = {}) {
  const safeDays = Math.max(7, Math.min(90, roundInt(days) || 30));
  const today = localDateInZone(new Date(), timeZone);
  const from = addDays(today, -(safeDays - 1));
  const yesterdayDate = addDays(today, -1);

  // Refresh today's live snapshot in the persistent table.
  const todaySnapshot = await upsertDailySnapshot(userId, timeZone, today);

  // Read stored history for the requested window.
  const storedRows = await query(
    `SELECT * FROM daily_progress_snapshots
     WHERE user_id = ? AND snapshot_date >= ? AND snapshot_date <= ?
     ORDER BY snapshot_date ASC`,
    [userId, from, today]
  );

  const byDate = new Map();
  for (const row of storedRows) {
    const normalized = normalizeSnapshotRow(row);
    if (normalized?.date) byDate.set(normalized.date, normalized);
  }
  byDate.set(today, todaySnapshot);

  // Ensure yesterday exists in the table without overwriting if it's already stored.
  if (!byDate.has(yesterdayDate)) {
    try {
      const ySnap = await upsertDailySnapshot(userId, timeZone, yesterdayDate);
      byDate.set(yesterdayDate, ySnap);
    } catch {
      // Leave absent if backfill fails
    }
  }

  const series = [];
  for (let date = from; date <= today; date = addDays(date, 1)) {
    series.push(byDate.get(date) || emptySnapshot(date));
  }

  const yesterday = byDate.get(yesterdayDate) || null;
  const deltas = yesterday
    ? {
        score_delta: todaySnapshot.productivity_score - yesterday.productivity_score,
        progress_percent_delta: todaySnapshot.daily_progress_percent - yesterday.daily_progress_percent,
        tasks_completed_delta: todaySnapshot.tasks_completed - yesterday.tasks_completed,
        habits_completed_delta: todaySnapshot.habits_completed - yesterday.habits_completed,
        focus_seconds_delta: todaySnapshot.focus_actual_seconds - yesterday.focus_actual_seconds,
      }
    : null;

  const weekSeries = series.slice(-7);
  const monthSeries = series.slice(-30);

  return {
    date: today,
    timezone: timeZone,
    today: todaySnapshot,
    yesterday,
    deltas,
    week: summarizeSnapshotSeries(weekSeries),
    month: summarizeSnapshotSeries(monthSeries),
    history: series,
  };
}
