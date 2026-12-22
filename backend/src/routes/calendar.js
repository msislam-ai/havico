import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, badRequest } from '../utils/errors.js';
import { getCalendarItems } from '../services/calendarData.js';
import { addLocalDays, localDateInZone, localDateRangeUtc, sqlUtcToEpoch } from '../services/scheduler.js';

const router = Router();
router.use(requireAuth);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
);
const rangeSchema = z.object({ from: dateSchema, to: dateSchema }).strict();
const DAY_MS = 86400000;

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = rangeSchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { from, to } = parsed.data;
    const dayCount = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
    if (dayCount < 0) throw badRequest('The calendar start date must not be after its end date');
    if (dayCount > 366) throw badRequest('Calendar ranges cannot exceed one year');
    res.json({
      from,
      to,
      items: await getCalendarItems(req.user.id, req.user.timezone, from, to),
    });
  })
);

router.get(
  '/today',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const throughDate = addLocalDays(today, 7);
    const now = Date.now();
    const todayBounds = localDateRangeUtc(today, today, req.user.timezone);
    const items = await getCalendarItems(req.user.id, req.user.timezone, today, throughDate);
    const todayItems = items.filter((item) =>
      Date.parse(item.starts_at) < Date.parse(todayBounds.end)
      && Date.parse(item.ends_at) > Date.parse(todayBounds.start)
    );
    const upcomingDeadlines = items
      .filter((item) =>
        ['task', 'exam'].includes(item.kind)
        && item.occurrence_date >= today
        && !(item.kind === 'task' && item.status === 'completed')
        && !(item.kind === 'exam' && item.completed)
      )
      .slice(0, 5);
    const nextEvent = items.find((item) =>
      ['event', 'routine'].includes(item.kind)
      && item.status !== 'skipped'
      && Date.parse(item.starts_at) >= now
    ) || null;
    const upcomingEvents = items
      .filter((item) =>
        ['event', 'routine'].includes(item.kind)
        && item.status !== 'skipped'
        && Date.parse(item.starts_at) >= now
      )
      .slice(0, 5);
    const completedActivities = todayItems.filter((item) => item.kind === 'routine' && item.status === 'completed');
    const completedTodayTasks = await query(
      `SELECT id, title, description, priority, completed_at
       FROM tasks
       WHERE user_id = ? AND status = 'completed' AND completed_at >= ? AND completed_at < ?`,
      [req.user.id, todayBounds.start, todayBounds.end]
    );
    for (const task of completedTodayTasks) {
      const completedAt = new Date(sqlUtcToEpoch(task.completed_at)).toISOString();
      completedActivities.push({
        id: `task:${task.id}:completed`,
        kind: 'task',
        source_id: String(task.id),
        occurrence_date: today,
        title: task.title,
        description: task.description,
        category: 'task',
        color: null,
        starts_at: completedAt,
        ends_at: completedAt,
        all_day: false,
        status: 'completed',
        priority: task.priority,
        completed: true,
        read_only: true,
      });
    }
    res.json({
      date: today,
      today_items: todayItems,
      completed_activities: completedActivities,
      next_event: nextEvent,
      upcoming_events: upcomingEvents,
      upcoming_deadlines: upcomingDeadlines,
    });
  })
);

export default router;
