import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { recordUserActivitySnapshot } from '../services/dashboardHistory.js';
import { processHabitCheckInReward } from '../services/rewards.js';
import {
  addDays,
  calculateHabitMissedInfo,
  calculateHabitStats,
  createdLocalDate,
  dayCountInMonth,
  isDateString,
  isHabitScheduled,
  localDateInZone,
  rankTodayHabits,
  weekStart,
} from '../services/habits.js';

const router = Router();
router.use(requireAuth);

const COLORS = ['#64748b', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899'];
const ICONS = ['book-open', 'dumbbell', 'code-2', 'droplets', 'sunrise', 'heart', 'brain', 'leaf', 'target', 'sparkles'];
const FREQUENCIES = ['daily', 'weekly', 'days'];

const nullableText = (max) => z.string().trim().max(max).nullable().optional();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isDateString, 'Enter a valid date');
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const targetDaysSchema = z.array(z.number().int().min(0).max(6)).max(7).refine(
  (days) => new Set(days).size === days.length,
  'Target days must not contain duplicates'
);

const fields = {
  name: z.string().trim().min(1).max(160),
  description: nullableText(5000),
  category: nullableText(60),
  color: z.enum(COLORS).nullable().optional(),
  icon: z.enum(ICONS).nullable().optional(),
  frequency: z.enum(FREQUENCIES),
  target_days: targetDaysSchema.optional(),
  weekly_target: z.number().int().min(1).max(7).nullable().optional(),
};

function validateSchedule(data, ctx) {
  if (data.frequency === 'days' && (!data.target_days || data.target_days.length === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['target_days'], message: 'Select at least one target day' });
  }
  if (data.frequency === 'weekly' && !data.weekly_target) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['weekly_target'], message: 'Set a weekly target from 1 to 7' });
  }
}

const createSchema = z.object({
  ...fields,
  description: fields.description.default(null),
  category: fields.category.default(null),
  color: fields.color.default(null),
  icon: fields.icon.default(null),
  frequency: fields.frequency.default('daily'),
  target_days: targetDaysSchema.default([]),
  weekly_target: fields.weekly_target.default(null),
}).strict().superRefine(validateSchedule);

const updateSchema = z.object(fields)
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update')
  .superRefine((data, ctx) => {
    if (data.frequency === 'days' && data.target_days !== undefined && data.target_days.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['target_days'], message: 'Select at least one target day' });
    }
    if (data.frequency === 'weekly' && data.weekly_target === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['weekly_target'], message: 'Set a weekly target from 1 to 7' });
    }
  });

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid habit ID');
const archiveSchema = z.object({ archived: z.boolean() }).strict();
const checkInSchema = z.object({ date: dateSchema.optional() }).strict().default({});
const listQuerySchema = z.object({ include_archived: z.enum(['true', 'false']).default('false') }).strict();
const monthQuerySchema = z.object({ month: monthSchema.optional() }).strict();
const historyQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  month: monthSchema.optional(),
}).strict().refine(({ from, to, month }) => !(month && (from || to)), 'Use either month or from/to');

function targetDaysFromMask(mask) {
  return Array.from({ length: 7 }, (_, day) => day).filter((day) => (Number(mask || 0) & (1 << day)) !== 0);
}

function publicHabit(row, timeZone) {
  return {
    ...row,
    id: String(row.id),
    days_of_week: Number(row.days_of_week || 0),
    target_days: targetDaysFromMask(row.days_of_week),
    weekly_target: row.weekly_target === null ? null : Number(row.weekly_target),
    archived: Boolean(row.archived),
    created_local_date: createdLocalDate(row.created_at, timeZone),
  };
}

function normalizeSchedule(data) {
  const days = data.target_days || [];
  return {
    ...data,
    days_of_week: data.frequency === 'days'
      ? days.reduce((mask, day) => mask | (1 << day), 0)
      : null,
    weekly_target: data.frequency === 'weekly' ? data.weekly_target : null,
  };
}

async function loadOwnedHabit(userId, habitId) {
  const [habit] = await query('SELECT * FROM habits WHERE id = ? AND user_id = ? LIMIT 1', [habitId, userId]);
  if (!habit) throw notFound('Habit not found');
  return habit;
}

function currentMonth(date) {
  return date.slice(0, 7);
}

async function getWeekStartsOn(userId) {
  const [preferences] = await query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [userId]);
  return Number(preferences?.week_starts_on ?? 6);
}

function localMonthRange(month) {
  const from = `${month}-01`;
  const to = `${month}-${String(dayCountInMonth(month)).padStart(2, '0')}`;
  return { from, to };
}

function groupLogsByHabit(logs) {
  const grouped = new Map();
  for (const log of logs) {
    const id = String(log.habit_id);
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push(log.log_date);
  }
  return grouped;
}

function habitWithStats(row, logsByHabit, today, weekStartsOn, timeZone) {
  const habit = publicHabit(row, timeZone);
  const dates = logsByHabit.get(String(row.id)) || [];
  return { ...habit, stats: calculateHabitStats(habit, dates, today, weekStartsOn) };
}

function countByHabit(logs, date) {
  const counts = new Map();
  for (const log of logs) {
    if (log.log_date !== date) continue;
    const id = String(log.habit_id);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const includeArchived = parsed.data.include_archived === 'true';
    const habits = await query(
      `SELECT * FROM habits WHERE user_id = ?${includeArchived ? '' : ' AND archived = 0'} ORDER BY archived ASC, created_at DESC, id DESC`,
      [req.user.id]
    );
    res.json({ habits: habits.map((habit) => publicHabit(habit, req.user.timezone)) });
  })
);

router.get(
  '/today',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const weekStartsOn = await getWeekStartsOn(req.user.id);
    const thisWeek = weekStart(today, weekStartsOn);
    const habits = await query('SELECT * FROM habits WHERE user_id = ? AND archived = 0 ORDER BY created_at DESC', [req.user.id]);
    const logs = await query(
      'SELECT habit_id, log_date FROM habit_logs WHERE user_id = ? AND log_date >= ? AND log_date <= ?',
      [req.user.id, thisWeek, today]
    );
    const todayCounts = countByHabit(logs, today);
    const weekCounts = new Map();
    for (const log of logs) {
      const id = String(log.habit_id);
      weekCounts.set(id, (weekCounts.get(id) || 0) + 1);
    }
    const allLogs = await query(
      `SELECT l.habit_id, l.log_date FROM habit_logs l
       INNER JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id
       WHERE l.user_id = ? AND h.archived = 0`,
      [req.user.id]
    );
    const logsByHabit = groupLogsByHabit(allLogs);
    const visible = habits.filter((habit) => {
      if (habit.frequency === 'weekly') {
        return (weekCounts.get(String(habit.id)) || 0) < Number(habit.weekly_target) || todayCounts.has(String(habit.id));
      }
      return isHabitScheduled(habit, today);
    });
    const result = rankTodayHabits(visible.map((habit) => {
      const enriched = habitWithStats(habit, logsByHabit, today, weekStartsOn, req.user.timezone);
      const dates = logsByHabit.get(String(habit.id)) || [];
      const missed = calculateHabitMissedInfo(enriched, dates, today, weekStartsOn);
      const completedToday = todayCounts.has(String(habit.id));
      return {
        ...enriched,
        ...missed,
        at_risk: completedToday ? false : missed.at_risk,
        completed: completedToday,
        week_completed: weekCounts.get(String(habit.id)) || 0,
      };
    }));
    const completed = result.filter((habit) => habit.completed).length;
    const missedCount = result.filter((habit) => !habit.completed && (habit.missed_last_scheduled || habit.at_risk)).length;
    res.json({
      date: today,
      completed,
      total: result.length,
      missed_count: missedCount,
      completion_percentage: result.length ? Math.round((completed / result.length) * 100) : 0,
      habits: result,
    });
  })
);

router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const parsed = monthQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const today = localDateInZone(new Date(), req.user.timezone);
    const month = parsed.data.month || currentMonth(today);
    const { from, to } = localMonthRange(month);
    const weekStartsOn = await getWeekStartsOn(req.user.id);
    const habits = await query('SELECT * FROM habits WHERE user_id = ? AND archived = 0 ORDER BY created_at DESC', [req.user.id]);
    const logs = await query(
      `SELECT l.habit_id, l.log_date FROM habit_logs l
       INNER JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id
       WHERE l.user_id = ? AND h.archived = 0`,
      [req.user.id]
    );
    const logsByHabit = groupLogsByHabit(logs);
    const activeHabits = habits.map((habit) => habitWithStats(habit, logsByHabit, today, weekStartsOn, req.user.timezone));
    const completedDays = activeHabits.reduce((sum, habit) => sum + habit.stats.total_completed_days, 0);
    const consistency = activeHabits.length
      ? Math.round(activeHabits.reduce((sum, habit) => sum + habit.stats.completion_rate, 0) / activeHabits.length)
      : 0;
    const weekFirst = addDays(today, -6);
    const weeklyProgress = [];
    for (let date = weekFirst; date <= today; date = addDays(date, 1)) {
      const scheduled = habits.filter((habit) => habit.frequency !== 'weekly' && isHabitScheduled(habit, date)).length;
      weeklyProgress.push({
        date,
        completed: logs.filter((log) => log.log_date === date).length,
        scheduled,
      });
    }
    const monthLogs = new Map();
    for (const log of logs) {
      if (log.log_date < from || log.log_date > to) continue;
      monthLogs.set(log.log_date, (monthLogs.get(log.log_date) || 0) + 1);
    }
    const heatmap = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const scheduled = habits.filter((habit) => habit.frequency !== 'weekly' && isHabitScheduled(habit, date)).length;
      const completed = monthLogs.get(date) || 0;
      heatmap.push({ date, completed, scheduled, percentage: scheduled ? Math.min(100, Math.round((completed / scheduled) * 100)) : null });
    }
    const bestHabits = [...activeHabits]
      .sort((a, b) => b.stats.completion_rate - a.stats.completion_rate || b.stats.total_completed_days - a.stats.total_completed_days)
      .slice(0, 3);

    res.json({
      date: today,
      month,
      total_habits: habits.length,
      total_completed_days: completedDays,
      consistency,
      weekly_progress: weeklyProgress,
      monthly_heatmap: heatmap,
      habits: activeHabits,
      best_habits: bestHabits,
    });
  })
);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    let { from, to } = parsed.data;
    if (parsed.data.month) ({ from, to } = localMonthRange(parsed.data.month));
    if (!from && !to) {
      const today = localDateInZone(new Date(), req.user.timezone);
      from = `${currentMonth(today)}-01`;
      to = today;
    }
    from ||= to;
    to ||= from;
    if (from > to) throw badRequest('The history start date must not be after its end date');
    const logs = await query(
      `SELECT l.id, l.habit_id, h.name, h.color, h.icon, l.log_date, l.value, l.note, l.created_at
       FROM habit_logs l
       INNER JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id
       WHERE l.user_id = ? AND l.log_date BETWEEN ? AND ?
       ORDER BY l.log_date DESC, l.created_at DESC`,
      [req.user.id, from, to]
    );
    res.json({ from, to, check_ins: logs.map((log) => ({ ...log, id: String(log.id), habit_id: String(log.habit_id) })) });
  })
);

router.post(
  '/',
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const data = normalizeSchedule(req.body);
    const [result] = await pool.execute(
      `INSERT INTO habits
         (user_id, name, description, category, color, icon, frequency, days_of_week, weekly_target)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id, data.name, data.description, data.category, data.color, data.icon,
        data.frequency, data.days_of_week, data.weekly_target,
      ]
    );
    const habit = await loadOwnedHabit(req.user.id, result.insertId);
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(201).json({ habit: publicHabit(habit, req.user.timezone) });
  })
);

router.get(
  '/:id/stats',
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const habit = await loadOwnedHabit(req.user.id, habitId);
    const weekStartsOn = await getWeekStartsOn(req.user.id);
    const logs = await query('SELECT log_date FROM habit_logs WHERE habit_id = ? AND user_id = ? ORDER BY log_date', [
      habitId, req.user.id,
    ]);
    const today = localDateInZone(new Date(), req.user.timezone);
    const result = publicHabit(habit, req.user.timezone);
    res.json({
      habit: result,
      stats: calculateHabitStats(result, logs.map((log) => log.log_date), today, weekStartsOn),
      history: logs.map((log) => log.log_date),
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const habit = await loadOwnedHabit(req.user.id, habitId);
    res.json({ habit: publicHabit(habit, req.user.timezone) });
  })
);

router.patch(
  '/:id',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const existing = await loadOwnedHabit(req.user.id, habitId);
    const existingPublic = publicHabit(existing, req.user.timezone);
    const merged = {
      name: existing.name,
      description: existing.description,
      category: existing.category,
      color: existing.color,
      icon: existing.icon,
      frequency: existing.frequency,
      target_days: existingPublic.target_days,
      weekly_target: existing.weekly_target === null ? null : Number(existing.weekly_target),
      ...req.body,
    };
    const checked = createSchema.safeParse(merged);
    if (!checked.success) throw checked.error;
    const data = normalizeSchedule(checked.data);
    await pool.execute(
      `UPDATE habits SET name = ?, description = ?, category = ?, color = ?, icon = ?,
         frequency = ?, days_of_week = ?, weekly_target = ?
       WHERE id = ? AND user_id = ?`,
      [
        data.name, data.description, data.category, data.color, data.icon, data.frequency,
        data.days_of_week, data.weekly_target, habitId, req.user.id,
      ]
    );
    const updated = await loadOwnedHabit(req.user.id, habitId);
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.json({ habit: publicHabit(updated, req.user.timezone) });
  })
);

router.patch(
  '/:id/archive',
  validate(archiveSchema),
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'UPDATE habits SET archived = ? WHERE id = ? AND user_id = ?',
      [req.body.archived ? 1 : 0, habitId, req.user.id]
    );
    if (result.affectedRows === 0) {
      await loadOwnedHabit(req.user.id, habitId);
    }
    const habit = await loadOwnedHabit(req.user.id, habitId);
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.json({ habit: publicHabit(habit, req.user.timezone) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const [result] = await pool.execute('DELETE FROM habits WHERE id = ? AND user_id = ?', [habitId, req.user.id]);
    if (result.affectedRows === 0) throw notFound('Habit not found');
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(204).end();
  })
);

router.post(
  '/:id/check-ins',
  validate(checkInSchema),
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const habit = await loadOwnedHabit(req.user.id, habitId);
    if (habit.archived) throw conflict('Archived habits cannot be checked in');
    const today = localDateInZone(new Date(), req.user.timezone);
    const logDate = req.body.date || today;
    if (logDate > today) throw badRequest('Future check-ins are not allowed');
    if (createdLocalDate(habit.created_at, req.user.timezone) > logDate) {
      throw badRequest('Check-ins cannot be added before the habit was created');
    }
    if (!isHabitScheduled(habit, logDate)) throw badRequest('This habit is not scheduled for that day');
    try {
      const [result] = await pool.execute(
        'INSERT INTO habit_logs (user_id, habit_id, log_date, value) VALUES (?, ?, ?, 1)',
        [req.user.id, habitId, logDate]
      );
      await recordUserActivitySnapshot(req.user.id, req.user.timezone);
      let rewards = null;
      try {
        rewards = await processHabitCheckInReward(req.user.id, req.user.timezone, habit, logDate);
      } catch (err) {
        console.warn('[rewards] habit check-in reward skipped:', err.message);
      }
      const payload = { check_in: { id: String(result.insertId), habit_id: habitId, date: logDate } };
      res.status(201).json(rewards ? { ...payload, rewards } : payload);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw conflict('This habit is already checked off for that date');
      throw err;
    }
  })
);

router.delete(
  '/:id/check-ins/:date',
  asyncHandler(async (req, res) => {
    const habitId = idSchema.parse(req.params.id);
    const logDate = dateSchema.parse(req.params.date);
    await loadOwnedHabit(req.user.id, habitId);
    await pool.execute(
      'DELETE FROM habit_logs WHERE habit_id = ? AND user_id = ? AND log_date = ?',
      [habitId, req.user.id, logDate]
    );
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(204).end();
  })
);

export default router;
