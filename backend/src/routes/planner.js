import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { getCalendarItems } from '../services/calendarData.js';
import {
  addLocalDays,
  findOverlaps,
  localDateInZone,
  localDateRangeUtc,
  sqlUtcToEpoch,
  utcDateTime,
  zonedDateTimeToEpoch,
} from '../services/scheduler.js';
import {
  buildTomorrowDate,
  computeWorkloadSummary,
  getAvailableSlots,
  selectTopFocus,
  suggestTasks,
} from '../services/dailyPlanner.js';
import {
  calculateHabitMissedInfo,
  calculateHabitStats,
  createdLocalDate,
  isHabitScheduled,
  rankTodayHabits,
  weekStart,
} from '../services/habits.js';
import { recordUserActivitySnapshot } from '../services/dashboardHistory.js';

const router = Router();
router.use(requireAuth);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const idSchema = z.string().regex(/^[1-9]\d{0,19}$/);
const planQuerySchema = z.object({ date: dateSchema.optional() }).strict();

const approveSchema = z.object({
  date: dateSchema,
  allow_conflicts: z.boolean().default(false),
  plans: z.array(z.object({
    task_id: idSchema,
    start_time: timeSchema,
    end_time: timeSchema,
  }).strict()).min(1).max(10),
}).strict().refine(
  ({ plans }) => new Set(plans.map(({ task_id }) => task_id)).size === plans.length,
  'A task can only be scheduled once per approval'
);

const decisionSchema = z.object({
  date: dateSchema,
  item_key: z.string().regex(/^(task|habit):[1-9]\d{0,19}$/, 'Invalid planner item key'),
  decision: z.enum(['rejected', 'postponed']).default('rejected'),
  reason: z.string().trim().max(255).optional().nullable(),
}).strict();

const decisionDeleteSchema = z.object({
  date: dateSchema,
  item_key: z.string().regex(/^(task|habit):[1-9]\d{0,19}$/),
}).strict();

const postponeSchema = z.object({
  task_id: idSchema,
  from_date: dateSchema,
  to_date: dateSchema.optional(),
}).strict();

const rescheduleSchema = z.object({
  date: dateSchema,
  start_time: timeSchema,
  end_time: timeSchema,
  allow_conflicts: z.boolean().default(false),
}).strict();

const preferencesSchema = z.object({
  start_time: timeSchema.optional(),
  end_time: timeSchema.optional(),
  max_daily_min: z.number().int().min(60).max(840).optional(),
  break_min: z.number().int().min(0).max(30).optional(),
  default_duration_min: z.number().int().min(10).max(180).optional(),
}).strict().refine(
  (data) => Object.keys(data).length > 0,
  'Provide at least one planner preference to update'
);

function isFixedScheduleItem(item) {
  return ['event', 'routine', 'exam'].includes(item.kind)
    && item.status !== 'cancelled'
    && item.status !== 'skipped';
}

function normalizeTime(value, fallback) {
  const s = value ? String(value).slice(0, 5) : '';
  return /^\d{2}:\d{2}$/.test(s) ? s : fallback;
}

function habitReason(habit) {
  if (habit.completed) return 'Completed today';
  if (habit.missed_yesterday) return 'Missed yesterday · keep your comeback going';
  if (habit.missed_last_scheduled) return 'Missed last scheduled day · get back on track';
  if (habit.at_risk) return 'At risk of missing this week';
  if (habit.stats?.current_streak > 0) return `Protect your ${habit.stats.current_streak}-day streak`;
  return 'Scheduled for today';
}

async function loadPlannerPreferences(userId) {
  const [row] = await query(
    `SELECT pomodoro_focus_min, short_break_min, week_starts_on,
            planner_start_time, planner_end_time, planner_max_daily_min
     FROM user_preferences WHERE user_id = ? LIMIT 1`,
    [userId]
  );
  return {
    default_duration_min: Number(row?.pomodoro_focus_min || 25),
    break_min: Math.min(30, Math.max(0, Number(row?.short_break_min ?? 5))),
    week_starts_on: Number(row?.week_starts_on ?? 6),
    start_time: normalizeTime(row?.planner_start_time, '08:00'),
    end_time: normalizeTime(row?.planner_end_time, '22:00'),
    max_daily_min: Math.min(840, Math.max(60, Number(row?.planner_max_daily_min ?? 360))),
  };
}

async function loadHabitsForDate(userId, date, timeZone, weekStartsOn, rejectedHabitIds) {
  const thisWeek = weekStart(date, weekStartsOn);
  const [habits, logs] = await Promise.all([
    query('SELECT * FROM habits WHERE user_id = ? AND archived = 0 ORDER BY created_at DESC', [userId]),
    query(
      `SELECT l.habit_id, l.log_date FROM habit_logs l
       INNER JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id
       WHERE l.user_id = ? AND h.archived = 0`,
      [userId]
    ),
  ]);

  const logsByHabit = new Map();
  const weekCounts = new Map();
  const dateCounts = new Map();
  for (const log of logs) {
    const id = String(log.habit_id);
    if (!logsByHabit.has(id)) logsByHabit.set(id, []);
    logsByHabit.get(id).push(log.log_date);
    if (log.log_date === date) dateCounts.set(id, (dateCounts.get(id) || 0) + 1);
    if (log.log_date >= thisWeek && log.log_date <= date) weekCounts.set(id, (weekCounts.get(id) || 0) + 1);
  }

  const visible = habits.filter((habit) => {
    if (rejectedHabitIds.has(String(habit.id))) return false;
    if (habit.frequency === 'weekly') {
      return (weekCounts.get(String(habit.id)) || 0) < Number(habit.weekly_target) || dateCounts.has(String(habit.id));
    }
    return isHabitScheduled(habit, date);
  });

  const enriched = visible.map((habit) => {
    const pub = {
      id: String(habit.id),
      name: habit.name,
      category: habit.category,
      color: habit.color,
      icon: habit.icon,
      frequency: habit.frequency,
      days_of_week: Number(habit.days_of_week || 0),
      weekly_target: habit.weekly_target == null ? null : Number(habit.weekly_target),
      created_local_date: createdLocalDate(habit.created_at, timeZone),
    };
    const dates = logsByHabit.get(pub.id) || [];
    const stats = calculateHabitStats(pub, dates, date, weekStartsOn);
    const missed = calculateHabitMissedInfo(pub, dates, date, weekStartsOn);
    const completed = dateCounts.has(pub.id);
    const item = {
      ...pub,
      stats,
      ...missed,
      at_risk: completed ? false : missed.at_risk,
      completed,
      week_completed: weekCounts.get(pub.id) || 0,
    };
    return { ...item, reason: habitReason(item) };
  });

  return rankTodayHabits(enriched);
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = planQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const today = localDateInZone(new Date(), req.user.timezone);
    const date = parsed.data.date || today;
    if (date < today) throw badRequest('The planner date cannot be in the past');
    const throughDate = addLocalDays(date, 7);

    const [items, tasks, prefs, decisions] = await Promise.all([
      getCalendarItems(req.user.id, req.user.timezone, addLocalDays(date, -1), throughDate),
      query(
        `SELECT t.id, t.title, t.status, t.priority, t.due_date, t.estimated_min,
                t.project_id, p.name AS project_name, p.priority AS project_priority, p.status AS project_status
         FROM tasks t
         LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
         WHERE t.user_id = ? AND t.status <> 'completed'
         ORDER BY t.due_date IS NULL, t.due_date, FIELD(t.priority, 'urgent','high','medium','low'), t.created_at`,
        [req.user.id]
      ),
      loadPlannerPreferences(req.user.id),
      query(
        `SELECT item_key, decision, reason, updated_at
         FROM planner_decisions
         WHERE user_id = ? AND plan_date = ?`,
        [req.user.id, date]
      ),
    ]);

    const rejectedTaskIds = new Set();
    const rejectedHabitIds = new Set();
    const rejectedMap = new Map();
    for (const row of decisions) {
      rejectedMap.set(row.item_key, row);
      if (row.item_key.startsWith('task:')) rejectedTaskIds.add(row.item_key.slice(5));
      if (row.item_key.startsWith('habit:')) rejectedHabitIds.add(row.item_key.slice(6));
    }

    const habitsToday = await loadHabitsForDate(
      req.user.id,
      date,
      req.user.timezone,
      prefs.week_starts_on,
      rejectedHabitIds
    );

    const dayRange = localDateRangeUtc(date, date, req.user.timezone);
    const dayStart = sqlUtcToEpoch(dayRange.start);
    const dayEnd = sqlUtcToEpoch(dayRange.end);
    const dayItems = items.filter((item) => item.kind === 'task'
      ? item.occurrence_date === date
      : Date.parse(item.starts_at) < dayEnd && Date.parse(item.ends_at) > dayStart);

    const fixedItems = dayItems.filter(isFixedScheduleItem);
    const scheduledTaskIds = new Set(fixedItems.map((item) => item.task_id).filter(Boolean));
    const scheduledTaskMinutes = fixedItems
      .filter((item) => item.task_id && item.status !== 'completed')
      .reduce((sum, item) => {
        const s = Date.parse(item.starts_at);
        const e = Date.parse(item.ends_at);
        return Number.isFinite(s) && Number.isFinite(e) && e > s ? sum + Math.round((e - s) / 60000) : sum;
      }, 0);

    const availableSlots = getAvailableSlots(date, req.user.timezone, fixedItems, Date.now(), {
      windowStart: prefs.start_time,
      windowEnd: prefs.end_time,
    });

    const candidateTasks = tasks.filter(
      (task) => !scheduledTaskIds.has(String(task.id)) && !rejectedTaskIds.has(String(task.id))
    );

    const { suggestions, overflow, plannedMinutes } = suggestTasks(
      candidateTasks,
      availableSlots,
      prefs.default_duration_min,
      req.user.timezone,
      {
        planDate: date,
        breakMin: prefs.break_min,
        maxDailyMin: Math.max(0, prefs.max_daily_min - scheduledTaskMinutes),
        maxSuggestions: 8,
        includeMeta: true,
      }
    );

    const taskById = new Map(tasks.map((t) => [String(t.id), t]));
    const rejectedItems = [...rejectedMap.entries()]
      .map(([itemKey, row]) => {
        if (itemKey.startsWith('task:')) {
          const taskId = itemKey.slice(5);
          const task = taskById.get(taskId);
          if (!task) return null;
          return {
            item_key: itemKey,
            kind: 'task',
            id: taskId,
            title: task.title,
            priority: task.priority,
            decision: row.decision,
            reason: row.reason || (row.decision === 'postponed' ? 'Postponed' : 'Skipped for this day'),
          };
        }
        return {
          item_key: itemKey,
          kind: 'habit',
          id: itemKey.slice(6),
          title: 'Skipped habit',
          decision: row.decision,
          reason: row.reason || 'Skipped for this day',
        };
      })
      .filter(Boolean);

    const workload = computeWorkloadSummary({
      availableSlots,
      fixedItems,
      scheduledTaskMinutes,
      suggestedMinutes: plannedMinutes,
      maxDailyMin: prefs.max_daily_min,
      overflowCount: overflow.length,
    });

    const formattedSuggestions = suggestions.map((suggestion) => ({ ...suggestion, date }));
    const topFocus = selectTopFocus(formattedSuggestions, habitsToday);

    const deadlines = [
      ...tasks
        .filter((task) => task.due_date && task.due_date <= throughDate)
        .map((task) => ({
          id: `task:${task.id}`,
          task_id: String(task.id),
          kind: 'task',
          title: task.title,
          due_date: task.due_date,
          priority: task.priority,
          status: task.status === 'todo' ? 'pending' : task.status,
          overdue: task.due_date < today,
        })),
      ...items
        .filter((item) => item.kind === 'exam' && item.occurrence_date <= throughDate && !item.completed)
        .map((item) => ({
          id: item.id,
          kind: 'exam',
          title: item.title,
          due_date: item.occurrence_date,
          priority: item.priority,
          status: item.status,
          overdue: false,
        })),
    ].sort((a, b) => a.due_date.localeCompare(b.due_date));

    res.json({
      date,
      today,
      preferences: {
        start_time: prefs.start_time,
        end_time: prefs.end_time,
        max_daily_min: prefs.max_daily_min,
        break_min: prefs.break_min,
        default_duration_min: prefs.default_duration_min,
      },
      workload,
      top_focus: topFocus,
      today_tasks: dayItems.filter((item) => item.kind === 'task'),
      scheduled_items: fixedItems,
      habits_today: habitsToday,
      deadlines,
      available_slots: availableSlots.map(({ start_time, end_time, duration_min }) => ({ start_time, end_time, duration_min })),
      suggestions: formattedSuggestions,
      overflow_tasks: overflow,
      rejected_items: rejectedItems,
      default_duration_min: prefs.default_duration_min,
    });
  })
);

router.post(
  '/approve',
  asyncHandler(async (req, res) => {
    const parsed = approveSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const { date, plans, allow_conflicts: allowConflicts } = parsed.data;
    const today = localDateInZone(new Date(), req.user.timezone);
    if (date < today) throw badRequest('Tasks cannot be scheduled in the past');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      const placeholders = plans.map(() => '?').join(',');
      const [tasks] = await connection.execute(
        `SELECT id, title, status FROM tasks
         WHERE user_id = ? AND id IN (${placeholders}) FOR UPDATE`,
        [req.user.id, ...plans.map((plan) => plan.task_id)]
      );
      if (tasks.length !== plans.length) throw notFound('One or more tasks were not found');
      if (tasks.some((task) => task.status === 'completed')) throw conflict('Completed tasks cannot be scheduled');

      const range = localDateRangeUtc(date, date, req.user.timezone);
      const dayStart = sqlUtcToEpoch(range.start);
      const dayEnd = sqlUtcToEpoch(range.end);
      const proposals = plans.map((plan) => {
        let start;
        let end;
        try {
          start = zonedDateTimeToEpoch(date, plan.start_time, req.user.timezone);
          const endDate = plan.end_time <= plan.start_time ? addLocalDays(date, 1) : date;
          if (endDate !== date && plan.end_time !== '00:00') throw new RangeError('End time must remain on the selected day');
          end = zonedDateTimeToEpoch(endDate, plan.end_time, req.user.timezone);
        } catch (error) {
          if (error instanceof RangeError) throw badRequest(error.message);
          throw error;
        }
        if (
          start < dayStart
          || end > dayEnd
          || end - start < 5 * 60000
          || end - start > 24 * 60 * 60000
          || (date === today && start < Date.now())
        ) {
          throw badRequest('Suggested time must fit within the selected day');
        }
        return {
          ...plan,
          id: `proposal:${plan.task_id}`,
          title: tasks.find((task) => String(task.id) === plan.task_id).title,
          starts_at: utcDateTime(start),
          ends_at: utcDateTime(end),
          start_epoch: start,
          end_epoch: end,
        };
      });

      const existing = (await getCalendarItems(req.user.id, req.user.timezone, addLocalDays(date, -1), date))
        .filter((item) => isFixedScheduleItem(item)
          && Date.parse(item.starts_at) < dayEnd
          && Date.parse(item.ends_at) > dayStart);
      const duplicateTask = existing.find((item) => plans.some((plan) => item.task_id === plan.task_id));
      if (duplicateTask) throw conflict('A selected task is already scheduled for this date', { duplicate: true });
      const conflicts = [
        ...findOverlaps(proposals, existing),
        ...proposals.flatMap((proposal, index) => findOverlaps([proposal], proposals.slice(0, index))),
      ];
      if (conflicts.length && !allowConflicts) {
        throw conflict('One or more suggested tasks overlap another scheduled item', {
          conflicts,
          requires_confirmation: true,
        });
      }

      const created = [];
      for (const proposal of proposals) {
        const [result] = await connection.execute(
          `INSERT INTO schedules
             (user_id, title, category, task_id, start_time, end_time, date, days_of_week,
              recurrence_unit, recurrence_interval, active_from, active_until, remind_before_min, notes)
           VALUES (?, ?, 'personal', ?, ?, ?, ?, NULL, 'none', 1, NULL, NULL, NULL, ?)`,
          [
            req.user.id, proposal.title, proposal.task_id, proposal.start_time, proposal.end_time,
            date, 'Added from Smart Daily Planner',
          ]
        );
        // Clear any earlier rejection if the user explicitly chose to accept it now.
        await connection.execute(
          'DELETE FROM planner_decisions WHERE user_id = ? AND plan_date = ? AND item_key = ?',
          [req.user.id, date, `task:${proposal.task_id}`]
        );
        created.push({ schedule_id: String(result.insertId), task_id: proposal.task_id });
      }
      await connection.commit();
      res.status(201).json({ scheduled: created, conflicts: allowConflicts ? conflicts : [] });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.post(
  '/decisions',
  validate(decisionSchema),
  asyncHandler(async (req, res) => {
    const { date, item_key: itemKey, decision, reason = null } = req.body;
    await pool.execute(
      `INSERT INTO planner_decisions (user_id, plan_date, item_key, decision, reason)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE decision = VALUES(decision), reason = VALUES(reason), updated_at = CURRENT_TIMESTAMP`,
      [req.user.id, date, itemKey, decision, reason]
    );
    res.status(201).json({ decision: { date, item_key: itemKey, decision, reason } });
  })
);

router.delete(
  '/decisions',
  asyncHandler(async (req, res) => {
    const parsed = decisionDeleteSchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    await pool.execute(
      'DELETE FROM planner_decisions WHERE user_id = ? AND plan_date = ? AND item_key = ?',
      [req.user.id, parsed.data.date, parsed.data.item_key]
    );
    res.status(204).end();
  })
);

router.post(
  '/postpone',
  validate(postponeSchema),
  asyncHandler(async (req, res) => {
    const { task_id: taskId, from_date: fromDate, to_date: requestedToDate } = req.body;
    const targetDate = requestedToDate || buildTomorrowDate(fromDate);
    if (targetDate <= fromDate) throw badRequest('Postpone target date must be after the current planning date');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute(
        'SELECT id, title, status, due_date FROM tasks WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
        [taskId, req.user.id]
      );
      if (!rows[0]) throw notFound('Task not found');
      if (rows[0].status === 'completed') throw conflict('Completed tasks cannot be postponed');

      await conn.execute(
        'UPDATE tasks SET due_date = ? WHERE id = ? AND user_id = ?',
        [targetDate, taskId, req.user.id]
      );
      // Remove any single-occurrence planner block on `fromDate` (leave recurring routines untouched).
      await conn.execute(
        `DELETE FROM schedules
         WHERE user_id = ? AND task_id = ? AND date = ? AND COALESCE(recurrence_unit, 'none') = 'none'`,
        [req.user.id, taskId, fromDate]
      );
      await conn.execute(
        `INSERT INTO planner_decisions (user_id, plan_date, item_key, decision, reason)
         VALUES (?, ?, ?, 'postponed', ?)
         ON DUPLICATE KEY UPDATE decision = 'postponed', reason = VALUES(reason), updated_at = CURRENT_TIMESTAMP`,
        [req.user.id, fromDate, `task:${taskId}`, `Postponed to ${targetDate}`]
      );
      await conn.execute(
        'DELETE FROM planner_decisions WHERE user_id = ? AND plan_date = ? AND item_key = ?',
        [req.user.id, targetDate, `task:${taskId}`]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }

    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.json({ task_id: taskId, from_date: fromDate, to_date: targetDate });
  })
);

router.patch(
  '/schedules/:id/reschedule',
  validate(rescheduleSchema),
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    const { date, start_time: startTime, end_time: endTime, allow_conflicts: allowConflicts } = req.body;
    const today = localDateInZone(new Date(), req.user.timezone);
    if (date < today) throw badRequest('Cannot reschedule into a past date');

    const [rows] = await query('SELECT * FROM schedules WHERE id = ? AND user_id = ? LIMIT 1', [scheduleId, req.user.id]);
    if (!rows) throw notFound('Scheduled block not found');
    if ((rows.recurrence_unit || 'none') !== 'none') {
      throw conflict('Recurring routines should be edited in Calendar');
    }

    let start;
    let end;
    try {
      start = zonedDateTimeToEpoch(date, startTime, req.user.timezone);
      end = zonedDateTimeToEpoch(date, endTime, req.user.timezone);
    } catch (error) {
      if (error instanceof RangeError) throw badRequest(error.message);
      throw error;
    }
    if (end - start < 5 * 60000) throw badRequest('End time must be at least 5 minutes after start time');
    if (date === today && start < Date.now()) throw badRequest('Start time must be in the future for today');

    const range = localDateRangeUtc(date, date, req.user.timezone);
    const dayStart = sqlUtcToEpoch(range.start);
    const dayEnd = sqlUtcToEpoch(range.end);
    const existing = (await getCalendarItems(req.user.id, req.user.timezone, addLocalDays(date, -1), date))
      .filter((item) => isFixedScheduleItem(item)
        && item.source_id !== scheduleId
        && Date.parse(item.starts_at) < dayEnd
        && Date.parse(item.ends_at) > dayStart);

    const conflicts = findOverlaps([{
      id: `schedule:${scheduleId}:${date}`,
      title: rows.title,
      starts_at: utcDateTime(start),
      ends_at: utcDateTime(end),
    }], existing);

    if (conflicts.length && !allowConflicts) {
      throw conflict('The new time overlaps another scheduled item', { conflicts, requires_confirmation: true });
    }

    await pool.execute(
      'UPDATE schedules SET date = ?, start_time = ?, end_time = ? WHERE id = ? AND user_id = ?',
      [date, startTime, endTime, scheduleId, req.user.id]
    );
    res.json({ schedule_id: scheduleId, date, start_time: startTime, end_time: endTime });
  })
);

router.delete(
  '/schedules/:id',
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    const [rows] = await query('SELECT id, recurrence_unit FROM schedules WHERE id = ? AND user_id = ? LIMIT 1', [scheduleId, req.user.id]);
    if (!rows) throw notFound('Scheduled block not found');
    if ((rows.recurrence_unit || 'none') !== 'none') {
      throw conflict('Recurring routines should be removed in Calendar');
    }
    await pool.execute('DELETE FROM schedules WHERE id = ? AND user_id = ?', [scheduleId, req.user.id]);
    res.status(204).end();
  })
);

router.patch(
  '/preferences',
  validate(preferencesSchema),
  asyncHandler(async (req, res) => {
    const current = await loadPlannerPreferences(req.user.id);
    const nextStart = req.body.start_time ?? current.start_time;
    const nextEnd = req.body.end_time ?? current.end_time;
    if (nextEnd <= nextStart) {
      throw badRequest('End of day must be after start of day');
    }
    const nextCap = req.body.max_daily_min ?? current.max_daily_min;
    const nextBreak = req.body.break_min ?? current.break_min;
    const nextDuration = req.body.default_duration_min ?? current.default_duration_min;

    await pool.execute(
      `UPDATE user_preferences
       SET planner_start_time = ?, planner_end_time = ?, planner_max_daily_min = ?,
           short_break_min = ?, pomodoro_focus_min = ?
       WHERE user_id = ?`,
      [`${nextStart}:00`, `${nextEnd}:00`, nextCap, nextBreak, nextDuration, req.user.id]
    );

    res.json({
      preferences: {
        start_time: nextStart,
        end_time: nextEnd,
        max_daily_min: nextCap,
        break_min: nextBreak,
        default_duration_min: nextDuration,
      },
    });
  })
);

export default router;
