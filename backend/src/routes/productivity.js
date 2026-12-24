import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, conflict } from '../utils/errors.js';
import {
  addDays,
  isHabitScheduled,
  localDateInZone,
  weekStart,
  createdLocalDate,
} from '../services/habits.js';
import { localDateRangeUtc, sqlUtcToEpoch } from '../services/scheduler.js';
import { normalizeSnapshotRow, upsertDailySnapshot } from '../services/dashboardHistory.js';

const router = Router();
router.use(requireAuth);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');
const querySchema = z.object({
  period: z.enum(['day', 'week', 'month']).default('week'),
  date: dateSchema.optional(),
}).strict();

function monthRange(date) {
  const [year, month] = date.split('-').map(Number);
  const from = `${date.slice(0, 7)}-01`;
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return [from, to];
}

function number(value) {
  return Number(value || 0);
}

function makeDailyRows(from, to) {
  const rows = new Map();
  for (let date = from; date <= to; date = addDays(date, 1)) {
    rows.set(date, {
      date,
      tasks_due: 0,
      tasks_completed: 0,
      tasks_completed_when_due: 0,
      focus_actual_seconds: 0,
      focus_planned_seconds: 0,
      study_actual_seconds: 0,
      study_planned_seconds: 0,
      habits_completed: 0,
    });
  }
  return rows;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const timeZone = req.user.timezone || 'UTC';
    const today = localDateInZone(new Date(), timeZone);
    const selectedDate = parsed.data.date || today;
    if (selectedDate > today) throw conflict('Choose today or an earlier date');

    const [preferences,] = await query(
      'SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1',
      [req.user.id]
    );
    const weekStartsOn = Number(preferences?.week_starts_on ?? 6);
    let from;
    let to;
    if (parsed.data.period === 'day') {
      from = selectedDate;
      to = selectedDate;
    } else if (parsed.data.period === 'week') {
      from = weekStart(selectedDate, weekStartsOn);
      to = addDays(from, 6);
    } else {
      [from, to] = monthRange(selectedDate);
    }

    const { start: utcStart, end: utcEnd } = localDateRangeUtc(from, to, timeZone);
    const habitTo = to < today ? to : today;
    const [
      dueRows,
      completedRows,
      focusTotalsRows,
      sessionRows,
      plannedStudyRows,
      habits,
      habitLogs,
      projectStatsRows,
      goalStatsRows,
    ] = await Promise.all([
      query(
        `SELECT due_date, COUNT(*) AS total, SUM(status = 'completed') AS completed
         FROM tasks
         WHERE user_id = ? AND due_date >= ? AND due_date <= ?
         GROUP BY due_date`,
        [req.user.id, from, to]
      ),
      query(
        `SELECT completed_at FROM tasks
         WHERE user_id = ? AND status = 'completed' AND completed_at >= ? AND completed_at < ?`,
        [req.user.id, utcStart, utcEnd]
      ),
      query(
        `SELECT COALESCE(SUM(actual_seconds), 0) AS focus_actual_seconds,
                COALESCE(SUM(planned_seconds), 0) AS focus_planned_seconds,
                COALESCE(SUM(CASE WHEN subject_id IS NOT NULL THEN actual_seconds ELSE 0 END), 0) AS study_actual_seconds,
                COALESCE(SUM(CASE WHEN subject_id IS NOT NULL THEN planned_seconds ELSE 0 END), 0) AS study_planned_seconds
         FROM focus_sessions
         WHERE user_id = ? AND mode = 'focus' AND status = 'completed'
           AND started_at >= ? AND started_at < ?`,
        [req.user.id, utcStart, utcEnd]
      ),
      query(
        `SELECT started_at, planned_seconds, actual_seconds, subject_id
         FROM focus_sessions
         WHERE user_id = ? AND mode = 'focus' AND status = 'completed'
           AND started_at >= ? AND started_at < ?`,
        [req.user.id, utcStart, utcEnd]
      ),
      query(
        `SELECT planned_date, COALESCE(SUM(planned_min), 0) AS planned_min
         FROM study_sessions
         WHERE user_id = ? AND planned_date >= ? AND planned_date <= ? AND status <> 'skipped'
         GROUP BY planned_date`,
        [req.user.id, from, to]
      ),
      query('SELECT id, frequency, days_of_week, weekly_target, created_at FROM habits WHERE user_id = ? AND archived = 0', [req.user.id]),
      habitTo < from
        ? Promise.resolve([])
        : query(
            `SELECT l.habit_id, l.log_date, COUNT(*) AS total
             FROM habit_logs l
             JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id AND h.archived = 0
             WHERE l.user_id = ? AND l.log_date >= ? AND l.log_date <= ?
             GROUP BY l.habit_id, l.log_date`,
            [req.user.id, from, habitTo]
          ),
      query(
        `SELECT COUNT(p.id) AS active_projects,
                COALESCE(ROUND(AVG(
                  CASE WHEN COALESCE(t.total_tasks, 0) = 0 THEN 0
                       ELSE 100 * t.completed_tasks / t.total_tasks END
                ), 1), 0) AS average_progress
         FROM projects p
         LEFT JOIN (
           SELECT user_id, project_id, COUNT(*) AS total_tasks,
                  SUM(status = 'completed') AS completed_tasks
           FROM tasks WHERE user_id = ? AND project_id IS NOT NULL
           GROUP BY user_id, project_id
         ) t ON t.user_id = p.user_id AND t.project_id = p.id
         WHERE p.user_id = ? AND p.status IN ('planning', 'active', 'on_hold')`,
        [req.user.id, req.user.id]
      ),
      query(
        `SELECT COUNT(g.id) AS active_goals,
                COALESCE(ROUND(AVG(
                  CASE WHEN g.progress_method = 'milestones'
                       THEN CASE WHEN COALESCE(m.total, 0) = 0 THEN 0 ELSE 100 * m.completed / m.total END
                       WHEN g.target_value > 0 THEN LEAST(100, 100 * g.current_value / g.target_value)
                       ELSE 0 END
                ), 1), 0) AS average_progress
         FROM goals g
         LEFT JOIN (
           SELECT user_id, goal_id, COUNT(*) AS total,
                  SUM(completed_at IS NOT NULL) AS completed
           FROM goal_milestones WHERE user_id = ?
           GROUP BY user_id, goal_id
         ) m ON m.user_id = g.user_id AND m.goal_id = g.id
         WHERE g.user_id = ? AND g.status IN ('active', 'paused') AND g.archived_at IS NULL`,
        [req.user.id, req.user.id]
      ),
    ]);

    const daily = makeDailyRows(from, to);
    for (const row of dueRows) {
      const item = daily.get(String(row.due_date).slice(0, 10));
      if (item) {
        item.tasks_due = number(row.total);
        item.tasks_completed_when_due = number(row.completed);
      }
    }
    for (const row of completedRows) {
      const date = localDateInZone(new Date(sqlUtcToEpoch(row.completed_at)), timeZone);
      const item = daily.get(date);
      if (item) item.tasks_completed += 1;
    }
    for (const row of sessionRows) {
      const date = localDateInZone(new Date(sqlUtcToEpoch(row.started_at)), timeZone);
      const item = daily.get(date);
      if (!item) continue;
      item.focus_actual_seconds += number(row.actual_seconds);
      item.focus_planned_seconds += number(row.planned_seconds);
      if (row.subject_id !== null) {
        item.study_actual_seconds += number(row.actual_seconds);
        item.study_planned_seconds += number(row.planned_seconds);
      }
    }
    for (const row of plannedStudyRows) {
      const item = daily.get(String(row.planned_date).slice(0, 10));
      if (item) item.study_planned_minutes = number(row.planned_min);
    }

    const logsByHabit = new Map();
    for (const log of habitLogs) {
      const key = String(log.habit_id);
      const date = String(log.log_date).slice(0, 10);
      if (!logsByHabit.has(key)) logsByHabit.set(key, new Map());
      logsByHabit.get(key).set(date, number(log.total));
      const item = daily.get(date);
      if (item) item.habits_completed += number(log.total);
    }

    let habitCompleted = 0;
    let habitExpected = 0;
    for (const habit of habits) {
      const createdDate = createdLocalDate(habit.created_at, timeZone);
      const dates = logsByHabit.get(String(habit.id)) || new Map();
      for (const count of dates.values()) habitCompleted += count;
      if (habit.frequency === 'weekly') {
        const target = number(habit.weekly_target) || 1;
        for (let startOfWeek = weekStart(from, weekStartsOn); startOfWeek <= habitTo; startOfWeek = addDays(startOfWeek, 7)) {
          const eligibleFrom = [from, createdDate, startOfWeek].sort().at(-1);
          const eligibleTo = [habitTo, addDays(startOfWeek, 6)].sort()[0];
          if (eligibleFrom <= eligibleTo) {
            const activeDays = Math.floor((Date.parse(`${eligibleTo}T00:00:00Z`) - Date.parse(`${eligibleFrom}T00:00:00Z`)) / 86400000) + 1;
            habitExpected += Math.ceil(target * activeDays / 7);
          }
        }
      } else {
        const firstDate = createdDate > from ? createdDate : from;
        for (let date = firstDate; date <= habitTo; date = addDays(date, 1)) {
          if (isHabitScheduled(habit, date)) habitExpected += 1;
        }
      }
    }

    // Read persistent historical snapshots so past days remain accurate even if records were later edited or deleted.
    if (to >= today && from <= today) {
      await upsertDailySnapshot(req.user.id, timeZone, today).catch(() => {});
    }
    const storedSnapshotRows = await query(
      `SELECT * FROM daily_progress_snapshots
       WHERE user_id = ? AND snapshot_date >= ? AND snapshot_date <= ?
       ORDER BY snapshot_date ASC`,
      [req.user.id, from, to]
    ).catch(() => []);
    const historySnapshots = storedSnapshotRows.map(normalizeSnapshotRow).filter(Boolean);
    const snapshotByDate = new Map(historySnapshots.map((s) => [s.date, s]));

    // For strictly past days that already have a persisted snapshot, prefer the snapshot values.
    const mergedDaily = [...daily.values()].map((item) => {
      const snap = snapshotByDate.get(item.date);
      if (!snap || item.date >= today) return item;
      return {
        ...item,
        tasks_due: Math.max(item.tasks_due, snap.tasks_planned),
        tasks_completed: Math.max(item.tasks_completed, snap.tasks_completed),
        habits_completed: Math.max(item.habits_completed, snap.habits_completed),
        habits_scheduled: snap.habits_scheduled,
        focus_actual_seconds: Math.max(item.focus_actual_seconds, snap.focus_actual_seconds),
        focus_planned_seconds: snap.focus_planned_seconds || item.focus_planned_seconds,
        study_actual_seconds: Math.max(item.study_actual_seconds, snap.study_actual_seconds),
        study_planned_minutes: Math.max(item.study_planned_minutes || 0, snap.study_planned_minutes),
        daily_progress_percent: snap.daily_progress_percent,
        productivity_score: snap.productivity_score,
        persisted: true,
      };
    });

    const focusTotals = focusTotalsRows[0] || {};
    const projects = projectStatsRows[0] || {};
    const goals = goalStatsRows[0] || {};
    res.json({
      period: parsed.data.period,
      from,
      to,
      timezone: timeZone,
      summary: {
        tasks_due: dueRows.reduce((total, row) => total + number(row.total), 0),
        tasks_completed: completedRows.length,
        tasks_completed_when_due: dueRows.reduce((total, row) => total + number(row.completed), 0),
        focus_actual_seconds: number(focusTotals.focus_actual_seconds),
        focus_planned_seconds: number(focusTotals.focus_planned_seconds),
        study_actual_seconds: number(focusTotals.study_actual_seconds),
        study_planned_seconds: number(focusTotals.study_planned_seconds),
        study_planned_minutes: plannedStudyRows.reduce((total, row) => total + number(row.planned_min), 0),
        habit_completed: habitCompleted,
        habit_expected: habitExpected,
        habit_consistency_percent: habitExpected ? Math.min(100, Math.round(habitCompleted * 100 / habitExpected)) : 0,
        active_projects: number(projects.active_projects),
        project_progress_percent: number(projects.average_progress),
        active_goals: number(goals.active_goals),
        goal_progress_percent: number(goals.average_progress),
      },
      daily: mergedDaily,
      history_snapshots: historySnapshots,
    });
  })
);

export default router;
