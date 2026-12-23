import { Router } from 'express';
import { z } from 'zod';
import { pool, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, badRequest } from '../utils/errors.js';
import { localDateUtcBounds } from '../services/focusTimer.js';

const router = Router();
router.use(requireAuth);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');

const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).strict();

const reviewSchema = z.object({
  mood: z.number().int().min(1).max(5).nullable(),
  energy: z.number().int().min(1).max(5).nullable(),
  reflection: z.string().trim().max(10000).nullable(),
  tomorrow_priorities: z.array(z.string().trim().min(1).max(255)).max(10),
}).strict();

function localDate(timeZone, value = new Date()) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function parseJson(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function assertReviewDate(date, timeZone) {
  if (date > localDate(timeZone)) throw badRequest('Daily reviews cannot be created for future dates');
}

export async function loadDailyReviewDay(userId, timeZone, date, executor = pool) {
  const bounds = localDateUtcBounds(date, timeZone);
  const [tasks] = await executor.execute(
    `SELECT id, title, status, priority, due_date, completed_at
     FROM tasks
     WHERE user_id = ? AND (
       (completed_at >= ? AND completed_at < ?)
       OR (completed_at IS NULL AND due_date = ? AND status <> 'completed')
     )
     ORDER BY FIELD(priority, 'urgent', 'high', 'medium', 'low'), due_date IS NULL, due_date, title`,
    [userId, bounds.start, bounds.end, date]
  );
  const [rows] = await executor.execute(
    'SELECT mood, energy, reflection, completed_tasks, incomplete_tasks, tomorrow_priorities, updated_at FROM daily_reviews WHERE user_id = ? AND review_date = ? LIMIT 1',
    [userId, date]
  );
  const saved = rows[0] || null;
  const completed = tasks.filter((task) => task.completed_at);
  const incomplete = tasks.filter((task) => !task.completed_at);
  return {
    date,
    tasks: {
      completed: saved?.completed_tasks ? parseJson(saved.completed_tasks) : completed,
      incomplete: saved?.incomplete_tasks ? parseJson(saved.incomplete_tasks) : incomplete,
    },
    review: saved ? {
      mood: saved.mood,
      energy: saved.energy,
      reflection: saved.reflection || '',
      tomorrow_priorities: parseJson(saved.tomorrow_priorities) || [],
      updated_at: saved.updated_at,
    } : {
      mood: null,
      energy: null,
      reflection: '',
      tomorrow_priorities: [],
      updated_at: null,
    },
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    let date = localDate(req.user.timezone);
    if (req.query.date !== undefined) {
      const parsed = dateSchema.safeParse(req.query.date);
      if (!parsed.success) throw parsed.error;
      date = parsed.data;
    }
    assertReviewDate(date, req.user.timezone);
    res.json(await loadDailyReviewDay(req.user.id, req.user.timezone, date));
  })
);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const [reviews] = await pool.execute(
      `SELECT review_date, mood, energy, reflection, tomorrow_priorities, updated_at
       FROM daily_reviews WHERE user_id = ? ORDER BY review_date DESC LIMIT ${toSqlLimit(parsed.data.limit, 30)}`,
      [req.user.id]
    );
    res.json({
      reviews: reviews.map((review) => ({
        ...review,
        tomorrow_priorities: parseJson(review.tomorrow_priorities) || [],
      })),
    });
  })
);

router.put(
  '/:date',
  validate(reviewSchema),
  asyncHandler(async (req, res) => {
    const date = dateSchema.parse(req.params.date);
    assertReviewDate(date, req.user.timezone);
    const day = await loadDailyReviewDay(req.user.id, req.user.timezone, date);
    await pool.execute(
      `INSERT INTO daily_reviews
         (user_id, review_date, mood, energy, reflection, completed_tasks, incomplete_tasks, tomorrow_priorities)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE mood = VALUES(mood), energy = VALUES(energy),
         reflection = VALUES(reflection), completed_tasks = VALUES(completed_tasks),
         incomplete_tasks = VALUES(incomplete_tasks), tomorrow_priorities = VALUES(tomorrow_priorities)`,
      [
        req.user.id,
        date,
        req.body.mood,
        req.body.energy,
        req.body.reflection,
        JSON.stringify(day.tasks.completed),
        JSON.stringify(day.tasks.incomplete),
        JSON.stringify(req.body.tomorrow_priorities),
      ]
    );
    res.json(await loadDailyReviewDay(req.user.id, req.user.timezone, date));
  })
);

export default router;
