import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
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
import { getAvailableSlots, suggestTasks } from '../services/dailyPlanner.js';

const router = Router();
router.use(requireAuth);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const taskIdSchema = z.string().regex(/^[1-9]\d{0,19}$/);
const planQuerySchema = z.object({ date: dateSchema.optional() }).strict();
const approveSchema = z.object({
  date: dateSchema,
  allow_conflicts: z.boolean().default(false),
  plans: z.array(z.object({
    task_id: taskIdSchema,
    start_time: timeSchema,
    end_time: timeSchema,
  }).strict()).min(1).max(10),
}).strict().refine(
  ({ plans }) => new Set(plans.map(({ task_id }) => task_id)).size === plans.length,
  'A task can only be scheduled once per approval'
);

function isFixedScheduleItem(item) {
  return ['event', 'routine', 'exam'].includes(item.kind)
    && item.status !== 'cancelled'
    && item.status !== 'skipped';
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
    const [items, tasks, preferences] = await Promise.all([
      getCalendarItems(req.user.id, req.user.timezone, addLocalDays(date, -1), throughDate),
      query(
        `SELECT id, title, status, priority, due_date, estimated_min
         FROM tasks WHERE user_id = ? AND status <> 'completed'
         ORDER BY due_date IS NULL, due_date, FIELD(priority, 'urgent','high','medium','low'), created_at`,
        [req.user.id]
      ),
      query('SELECT pomodoro_focus_min FROM user_preferences WHERE user_id = ?', [req.user.id]),
    ]);
    const dayRange = localDateRangeUtc(date, date, req.user.timezone);
    const dayStart = sqlUtcToEpoch(dayRange.start);
    const dayEnd = sqlUtcToEpoch(dayRange.end);
    const dayItems = items.filter((item) => item.kind === 'task'
      ? item.occurrence_date === date
      : Date.parse(item.starts_at) < dayEnd && Date.parse(item.ends_at) > dayStart);
    const fixedItems = dayItems.filter(isFixedScheduleItem);
    const scheduledTaskIds = new Set(fixedItems.map((item) => item.task_id).filter(Boolean));
    const availableSlots = getAvailableSlots(date, req.user.timezone, fixedItems);
    const defaultDuration = Number(preferences[0]?.pomodoro_focus_min || 25);
    const suggestions = suggestTasks(
      tasks.filter((task) => !scheduledTaskIds.has(String(task.id))),
      availableSlots,
      defaultDuration,
      req.user.timezone
    ).map((suggestion) => ({ ...suggestion, date }));
    const deadlines = [
      ...tasks
        .filter((task) => task.due_date && task.due_date <= throughDate)
        .map((task) => ({ id: `task:${task.id}`, kind: 'task', title: task.title, due_date: task.due_date, priority: task.priority, status: task.status })),
      ...items
        .filter((item) => item.kind === 'exam' && item.occurrence_date <= throughDate && !item.completed)
        .map((item) => ({ id: item.id, kind: 'exam', title: item.title, due_date: item.occurrence_date, priority: item.priority, status: item.status })),
    ].sort((a, b) => a.due_date.localeCompare(b.due_date));

    res.json({
      date,
      today_tasks: dayItems.filter((item) => item.kind === 'task'),
      scheduled_items: fixedItems,
      deadlines,
      available_slots: availableSlots.map(({ start_time, end_time, duration_min }) => ({ start_time, end_time, duration_min })),
      suggestions,
      default_duration_min: defaultDuration,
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

export default router;
