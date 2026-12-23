import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, badRequest, notFound } from '../utils/errors.js';
import { toIsoUtc } from '../services/focusTimer.js';
import { assertExamStudyPlan } from '../services/examPlanner.js';
import {
  loadOwnedSubject,
  loadOwnedTopic,
  localDateForInstant,
  studyPeriods,
  topicProgressStatus,
} from '../services/study.js';

const router = Router();
router.use(requireAuth);

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const STATUSES = ['not_started', 'in_progress', 'done'];
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid calendar date');
const idSchema = z.coerce.number().int().positive();
const colorSchema = z.string().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i).nullable();

const subjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(10000).nullable().optional(),
  color: colorSchema.optional(),
  priority: z.enum(PRIORITIES).default('medium'),
  daily_target_min: z.number().int().min(1).max(1440).nullable().optional(),
  weekly_target_min: z.number().int().min(1).max(10080).nullable().optional(),
}).strict();
const subjectUpdateSchema = subjectSchema.partial().extend({
  archived: z.boolean().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const topicSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(10000).nullable().optional(),
  priority: z.enum(PRIORITIES).default('medium'),
  status: z.enum(STATUSES).optional(),
  progress_percent: z.number().int().min(0).max(100).optional(),
}).strict();
const topicUpdateSchema = topicSchema.partial().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const planSchema = z.object({
  subject_id: idSchema,
  topic_id: idSchema.nullable().optional(),
  exam_id: idSchema.nullable().optional(),
  planned_date: dateSchema,
  planned_min: z.number().int().min(1).max(1440),
  status: z.enum(['planned', 'done', 'skipped']).default('planned'),
  notes: z.string().trim().max(500).nullable().optional(),
}).strict();
const planUpdateSchema = planSchema.partial().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const plansQuerySchema = z.object({
  from: dateSchema,
  to: dateSchema,
  exam_id: idSchema.optional(),
}).strict().refine(({ from, to }) => from <= to, 'The end date must be on or after the start date');
const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

const toId = (value) => idSchema.parse(value);
const toNumber = (value) => Number(value || 0);

function publicSubject(row) {
  return {
    ...row,
    id: Number(row.id),
    user_id: undefined,
    archived: !!row.archived,
    daily_target_min: row.daily_target_min === null ? null : toNumber(row.daily_target_min),
    weekly_target_min: row.weekly_target_min === null ? null : toNumber(row.weekly_target_min),
    topic_count: toNumber(row.topic_count),
    completed_topics: toNumber(row.completed_topics),
    average_progress: toNumber(row.average_progress),
  };
}

function publicTopic(row) {
  return {
    ...row,
    id: Number(row.id),
    user_id: undefined,
    subject_id: Number(row.subject_id),
    parent_id: row.parent_id === null ? null : Number(row.parent_id),
    progress_percent: toNumber(row.progress_percent),
  };
}

function publicPlan(row) {
  return {
    ...row,
    id: Number(row.id),
    user_id: undefined,
    subject_id: Number(row.subject_id),
    topic_id: row.topic_id === null ? null : Number(row.topic_id),
    exam_id: row.exam_id === null ? null : Number(row.exam_id),
    planned_min: Number(row.planned_min),
  };
}

function publicFocusSession(row) {
  return {
    id: Number(row.id),
    mode: row.mode,
    title: row.title,
    planned_seconds: Number(row.planned_seconds),
    actual_seconds: Number(row.actual_seconds),
    status: row.status,
    subject_id: row.subject_id === null ? null : Number(row.subject_id),
    subject_name: row.subject_name,
    subject_color: row.subject_color,
    topic_id: row.topic_id === null ? null : Number(row.topic_id),
    topic_title: row.topic_title,
    study_notes: row.study_notes,
    started_at: toIsoUtc(row.started_at),
    ended_at: toIsoUtc(row.ended_at),
  };
}

async function loadOwnedPlan(executor, userId, planId) {
  const [rows] = await executor.execute(
    'SELECT * FROM study_sessions WHERE id = ? AND user_id = ?',
    [planId, userId]
  );
  if (!rows[0]) throw notFound('Planned study session not found');
  return rows[0];
}

async function assertSubjectTopic(executor, userId, subjectId, topicId) {
  await loadOwnedSubject(executor, userId, subjectId, true);
  if (topicId !== undefined && topicId !== null) {
    await loadOwnedTopic(executor, userId, topicId, subjectId);
  }
}

async function actualSummary(userId, start, end) {
  const [rows] = await query(
    `SELECT COUNT(*) AS completed_sessions, COALESCE(SUM(actual_seconds), 0) AS actual_seconds
     FROM focus_sessions
     WHERE user_id = ? AND mode = 'focus' AND status = 'completed' AND subject_id IS NOT NULL
       AND started_at >= ? AND started_at < ?`,
    [userId, start, end]
  );
  return {
    completed_sessions: toNumber(rows.completed_sessions),
    actual_seconds: toNumber(rows.actual_seconds),
  };
}

function dateAfter(date, days) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

router.get(
  '/subjects',
  asyncHandler(async (req, res) => {
    const includeArchived = req.query.include_archived === 'true';
    const subjects = await query(
      `SELECT s.*,
              COUNT(t.id) AS topic_count,
              COALESCE(SUM(t.status = 'done'), 0) AS completed_topics,
              COALESCE(ROUND(AVG(t.progress_percent)), 0) AS average_progress
       FROM study_subjects s
       LEFT JOIN study_topics t ON t.subject_id = s.id AND t.user_id = s.user_id
       WHERE s.user_id = ?${includeArchived ? '' : ' AND s.archived = 0'}
       GROUP BY s.id
       ORDER BY s.archived, s.name`,
      [req.user.id]
    );
    res.json({ subjects: subjects.map(publicSubject) });
  })
);

router.post(
  '/subjects',
  validate(subjectSchema),
  asyncHandler(async (req, res) => {
    const { name, description = null, color = null, priority, daily_target_min = null, weekly_target_min = null } = req.body;
    const [result] = await pool.execute(
      `INSERT INTO study_subjects
         (user_id, name, description, color, priority, daily_target_min, weekly_target_min)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, name, description, color, priority, daily_target_min, weekly_target_min]
    );
    const [rows] = await pool.execute('SELECT * FROM study_subjects WHERE id = ? AND user_id = ?', [result.insertId, req.user.id]);
    res.status(201).json({ subject: publicSubject(rows[0]) });
  })
);

router.patch(
  '/subjects/:id',
  validate(subjectUpdateSchema),
  asyncHandler(async (req, res) => {
    const subjectId = toId(req.params.id);
    await loadOwnedSubject(pool, req.user.id, subjectId);
    const entries = Object.entries(req.body);
    await pool.execute(
      `UPDATE study_subjects SET ${entries.map(([key]) => `\`${key}\` = ?`).join(', ')} WHERE id = ? AND user_id = ?`,
      [...entries.map(([, value]) => value), subjectId, req.user.id]
    );
    const [rows] = await pool.execute('SELECT * FROM study_subjects WHERE id = ? AND user_id = ?', [subjectId, req.user.id]);
    res.json({ subject: publicSubject(rows[0]) });
  })
);

router.get(
  '/subjects/:subjectId/topics',
  asyncHandler(async (req, res) => {
    const subjectId = toId(req.params.subjectId);
    await loadOwnedSubject(pool, req.user.id, subjectId);
    const topics = await query(
      'SELECT * FROM study_topics WHERE user_id = ? AND subject_id = ? ORDER BY sort_order, created_at, id',
      [req.user.id, subjectId]
    );
    res.json({ topics: topics.map(publicTopic) });
  })
);

router.post(
  '/subjects/:subjectId/topics',
  validate(topicSchema),
  asyncHandler(async (req, res) => {
    const subjectId = toId(req.params.subjectId);
    await loadOwnedSubject(pool, req.user.id, subjectId, true);
    const progress = req.body.progress_percent ?? (req.body.status === 'done' ? 100 : req.body.status === 'in_progress' ? 50 : 0);
    const status = req.body.status ?? topicProgressStatus(progress);
    if (status !== topicProgressStatus(progress)) {
      throw badRequest('Topic status must match its progress percentage');
    }
    const [result] = await pool.execute(
      `INSERT INTO study_topics
         (user_id, subject_id, title, description, priority, status, progress_percent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, subjectId, req.body.title, req.body.description ?? null, req.body.priority, status, progress]
    );
    const [rows] = await pool.execute('SELECT * FROM study_topics WHERE id = ? AND user_id = ?', [result.insertId, req.user.id]);
    res.status(201).json({ topic: publicTopic(rows[0]) });
  })
);

router.patch(
  '/topics/:id',
  validate(topicUpdateSchema),
  asyncHandler(async (req, res) => {
    const topicId = toId(req.params.id);
    const current = await loadOwnedTopic(pool, req.user.id, topicId);
    const changes = { ...req.body };
    if (changes.progress_percent !== undefined) {
      const derived = topicProgressStatus(changes.progress_percent);
      if (changes.status && changes.status !== derived) throw badRequest('Topic status must match its progress percentage');
      changes.status = derived;
    } else if (changes.status) {
      changes.progress_percent = changes.status === 'done'
        ? 100
        : changes.status === 'not_started'
          ? 0
          : current.progress_percent > 0 && current.progress_percent < 100
            ? Number(current.progress_percent)
            : 50;
    }
    const entries = Object.entries(changes);
    await pool.execute(
      `UPDATE study_topics SET ${entries.map(([key]) => `\`${key}\` = ?`).join(', ')} WHERE id = ? AND user_id = ?`,
      [...entries.map(([, value]) => value), topicId, req.user.id]
    );
    const [rows] = await pool.execute('SELECT * FROM study_topics WHERE id = ? AND user_id = ?', [topicId, req.user.id]);
    res.json({ topic: publicTopic(rows[0]) });
  })
);

router.delete(
  '/topics/:id',
  asyncHandler(async (req, res) => {
    const topicId = toId(req.params.id);
    await loadOwnedTopic(pool, req.user.id, topicId);
    await pool.execute('DELETE FROM study_topics WHERE id = ? AND user_id = ?', [topicId, req.user.id]);
    res.status(204).end();
  })
);

router.get(
  '/plans',
  asyncHandler(async (req, res) => {
    const parsed = plansQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const plans = await query(
      `SELECT p.*, s.name AS subject_name, s.color AS subject_color, t.title AS topic_title, e.title AS exam_title
       FROM study_sessions p
       JOIN study_subjects s ON s.id = p.subject_id AND s.user_id = p.user_id
       LEFT JOIN study_topics t ON t.id = p.topic_id AND t.user_id = p.user_id
       LEFT JOIN exams e ON e.id = p.exam_id AND e.user_id = p.user_id
       WHERE p.user_id = ? AND p.planned_date BETWEEN ? AND ?${parsed.data.exam_id === undefined ? '' : ' AND p.exam_id = ?'}
       ORDER BY p.planned_date, p.created_at`,
      [req.user.id, parsed.data.from, parsed.data.to, ...(parsed.data.exam_id === undefined ? [] : [parsed.data.exam_id])]
    );
    res.json({ plans: plans.map(publicPlan) });
  })
);

router.post(
  '/plans',
  validate(planSchema),
  asyncHandler(async (req, res) => {
    const { subject_id, topic_id = null, exam_id = null, planned_date, planned_min, status, notes = null } = req.body;
    await assertSubjectTopic(pool, req.user.id, subject_id, topic_id);
    await assertExamStudyPlan(pool, req.user.id, subject_id, exam_id, planned_date);
    const [result] = await pool.execute(
      `INSERT INTO study_sessions (user_id, subject_id, topic_id, exam_id, planned_date, planned_min, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, subject_id, topic_id, exam_id, planned_date, planned_min, status, notes]
    );
    const [rows] = await pool.execute('SELECT * FROM study_sessions WHERE id = ? AND user_id = ?', [result.insertId, req.user.id]);
    res.status(201).json({ plan: publicPlan(rows[0]) });
  })
);

router.patch(
  '/plans/:id',
  validate(planUpdateSchema),
  asyncHandler(async (req, res) => {
    const planId = toId(req.params.id);
    const current = await loadOwnedPlan(pool, req.user.id, planId);
    const changes = { ...req.body };
    const subjectId = changes.subject_id ?? Number(current.subject_id);
    const topicId = Object.hasOwn(changes, 'topic_id') ? changes.topic_id : current.topic_id === null ? null : Number(current.topic_id);
    const examId = Object.hasOwn(changes, 'exam_id') ? changes.exam_id : current.exam_id === null ? null : Number(current.exam_id);
    if (Object.hasOwn(changes, 'subject_id') || Object.hasOwn(changes, 'topic_id')) {
      await assertSubjectTopic(pool, req.user.id, subjectId, topicId);
    }
    if (Object.hasOwn(changes, 'subject_id') || Object.hasOwn(changes, 'exam_id') || Object.hasOwn(changes, 'planned_date')) {
      await assertExamStudyPlan(pool, req.user.id, subjectId, examId, changes.planned_date ?? current.planned_date);
    }
    const entries = Object.entries(changes);
    await pool.execute(
      `UPDATE study_sessions SET ${entries.map(([key]) => `\`${key}\` = ?`).join(', ')} WHERE id = ? AND user_id = ?`,
      [...entries.map(([, value]) => value), planId, req.user.id]
    );
    const [rows] = await pool.execute('SELECT * FROM study_sessions WHERE id = ? AND user_id = ?', [planId, req.user.id]);
    res.json({ plan: publicPlan(rows[0]) });
  })
);

router.delete(
  '/plans/:id',
  asyncHandler(async (req, res) => {
    const planId = toId(req.params.id);
    await loadOwnedPlan(pool, req.user.id, planId);
    await pool.execute('DELETE FROM study_sessions WHERE id = ? AND user_id = ?', [planId, req.user.id]);
    res.status(204).end();
  })
);

router.get(
  '/sessions',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const sessions = await query(
      `SELECT f.*, s.name AS subject_name, s.color AS subject_color, t.title AS topic_title
       FROM focus_sessions f
       JOIN study_subjects s ON s.id = f.subject_id AND s.user_id = f.user_id
       LEFT JOIN study_topics t ON t.id = f.topic_id AND t.user_id = f.user_id
       WHERE f.user_id = ? AND f.mode = 'focus'
       ORDER BY f.started_at DESC, f.id DESC LIMIT ${toSqlLimit(parsed.data.limit, 20)}`,
      [req.user.id]
    );
    res.json({ sessions: sessions.map(publicFocusSession) });
  })
);

router.get(
  '/analytics',
  asyncHandler(async (req, res) => {
    const [preferences] = await query(
      'SELECT daily_study_target_min, weekly_study_target_min, week_starts_on FROM user_preferences WHERE user_id = ?',
      [req.user.id]
    );
    if (!preferences) throw notFound('Study preferences not found');
    const timezone = req.user.timezone || 'UTC';
    const periods = studyPeriods(timezone, Number(preferences.week_starts_on));
    const [today, week, month] = await Promise.all([
      actualSummary(req.user.id, periods.today.start, periods.today.end),
      actualSummary(req.user.id, periods.week.start, periods.week.end),
      actualSummary(req.user.id, periods.month.start, periods.month.end),
    ]);

    const [plannedRows, subjectRows, topics] = await Promise.all([
      query(
        `SELECT planned_date, COALESCE(SUM(planned_min), 0) AS planned_min
         FROM study_sessions
         WHERE user_id = ? AND planned_date >= ? AND planned_date < ? AND status <> 'skipped'
         GROUP BY planned_date`,
        [req.user.id, periods.week.startDate, periods.week.endDate]
      ),
      query(
        `SELECT s.id AS subject_id, s.name, s.color, s.daily_target_min, s.weekly_target_min,
                COALESCE(f.actual_seconds, 0) AS actual_seconds,
               COALESCE(d.daily_seconds, 0) AS daily_seconds,
                COALESCE(t.topic_count, 0) AS topic_count,
                COALESCE(t.completed_topics, 0) AS completed_topics,
                COALESCE(t.average_progress, 0) AS average_progress
         FROM study_subjects s
         LEFT JOIN (
           SELECT subject_id, SUM(actual_seconds) AS actual_seconds
           FROM focus_sessions
           WHERE user_id = ? AND mode = 'focus' AND status = 'completed' AND started_at >= ? AND started_at < ?
           GROUP BY subject_id
         ) f ON f.subject_id = s.id
         LEFT JOIN (
           SELECT subject_id, SUM(actual_seconds) AS daily_seconds
           FROM focus_sessions
           WHERE user_id = ? AND mode = 'focus' AND status = 'completed' AND started_at >= ? AND started_at < ?
           GROUP BY subject_id
         ) d ON d.subject_id = s.id
         LEFT JOIN (
           SELECT subject_id, COUNT(*) AS topic_count, SUM(status = 'done') AS completed_topics,
                  ROUND(AVG(progress_percent)) AS average_progress
           FROM study_topics WHERE user_id = ? GROUP BY subject_id
         ) t ON t.subject_id = s.id
         WHERE s.user_id = ? AND s.archived = 0
         ORDER BY actual_seconds DESC, s.name`,
        [
          req.user.id,
          periods.week.start,
          periods.week.end,
          req.user.id,
          periods.today.start,
          periods.today.end,
          req.user.id,
          req.user.id,
        ]
      ),
      query(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(t.status = 'done'), 0) AS completed,
                COALESCE(ROUND(AVG(t.progress_percent)), 0) AS average_progress
         FROM study_topics t
         JOIN study_subjects s ON s.id = t.subject_id AND s.user_id = t.user_id
         WHERE t.user_id = ? AND s.archived = 0`,
        [req.user.id]
      ),
    ]);

    const completedByDate = new Map();
    const sessions = await query(
      `SELECT started_at, actual_seconds FROM focus_sessions
       WHERE user_id = ? AND mode = 'focus' AND status = 'completed' AND subject_id IS NOT NULL
         AND started_at >= ? AND started_at < ?`,
      [req.user.id, periods.week.start, periods.week.end]
    );
    for (const session of sessions) {
      const date = localDateForInstant(new Date(`${session.started_at.replace(' ', 'T')}Z`), timezone);
      completedByDate.set(date, (completedByDate.get(date) || 0) + Number(session.actual_seconds));
    }
    const plannedByDate = new Map(plannedRows.map((row) => [row.planned_date, toNumber(row.planned_min)]));
    const daily = Array.from({ length: 7 }, (_, index) => {
      const date = dateAfter(periods.week.startDate, index);
      return {
        date,
        actual_seconds: completedByDate.get(date) || 0,
        planned_min: plannedByDate.get(date) || 0,
      };
    });

    res.json({
      date: periods.today.date,
      targets: {
        daily_study_target_min: Number(preferences.daily_study_target_min),
        weekly_study_target_min: Number(preferences.weekly_study_target_min),
      },
      today: { ...today, target_min: Number(preferences.daily_study_target_min) },
      week: { ...week, target_min: Number(preferences.weekly_study_target_min) },
      month,
      topics: {
        total: toNumber(topics[0].total),
        completed: toNumber(topics[0].completed),
        average_progress: toNumber(topics[0].average_progress),
      },
      daily,
      subjects: subjectRows.map((row) => ({
        subject_id: Number(row.subject_id),
        name: row.name,
        color: row.color,
        daily_target_min: row.daily_target_min === null ? null : Number(row.daily_target_min),
        weekly_target_min: row.weekly_target_min === null ? null : Number(row.weekly_target_min),
        actual_seconds: toNumber(row.actual_seconds),
        daily_seconds: toNumber(row.daily_seconds),
        topic_count: toNumber(row.topic_count),
        completed_topics: toNumber(row.completed_topics),
        average_progress: toNumber(row.average_progress),
      })),
    });
  })
);

router.get(
  '/widget',
  asyncHandler(async (req, res) => {
    const [preferences] = await query(
      'SELECT daily_study_target_min, weekly_study_target_min, week_starts_on FROM user_preferences WHERE user_id = ?',
      [req.user.id]
    );
    if (!preferences) throw notFound('Study preferences not found');
    const timezone = req.user.timezone || 'UTC';
    const periods = studyPeriods(timezone, Number(preferences.week_starts_on));
    const [today, activeRows, upcoming, recent, subjectCountRows] = await Promise.all([
      actualSummary(req.user.id, periods.today.start, periods.today.end),
      query(
        `SELECT f.mode, f.status, f.subject_id, f.topic_id, s.name AS subject_name, s.color AS subject_color, t.title AS topic_title
         FROM focus_timer_state f
         LEFT JOIN study_subjects s ON s.id = f.subject_id AND s.user_id = f.user_id
         LEFT JOIN study_topics t ON t.id = f.topic_id AND t.user_id = f.user_id
         WHERE f.user_id = ?`,
        [req.user.id]
      ),
      query(
        `SELECT p.id, p.subject_id, p.topic_id, p.exam_id, p.planned_date, p.planned_min,
                s.name AS subject_name, t.title AS topic_title, e.title AS exam_title
         FROM study_sessions p
         JOIN study_subjects s ON s.id = p.subject_id AND s.user_id = p.user_id
         LEFT JOIN study_topics t ON t.id = p.topic_id AND t.user_id = p.user_id
        LEFT JOIN exams e ON e.id = p.exam_id AND e.user_id = p.user_id
         WHERE p.user_id = ? AND p.status = 'planned' AND p.planned_date >= ? AND p.planned_date <= ?
         ORDER BY p.planned_date, p.created_at LIMIT 4`,
        [req.user.id, periods.today.date, dateAfter(periods.today.date, 7)]
      ),
      query(
        `SELECT s.id AS subject_id, s.name, s.color, MAX(f.started_at) AS last_studied_at
         FROM focus_sessions f JOIN study_subjects s ON s.id = f.subject_id AND s.user_id = f.user_id
         WHERE f.user_id = ? AND f.mode = 'focus' AND f.status = 'completed'
         GROUP BY s.id ORDER BY last_studied_at DESC LIMIT 3`,
        [req.user.id]
      ),
      query('SELECT COUNT(*) AS count FROM study_subjects WHERE user_id = ? AND archived = 0', [req.user.id]),
    ]);
    const active = activeRows[0] || null;
    res.json({
      date: periods.today.date,
      today: {
        actual_seconds: today.actual_seconds,
        target_min: Number(preferences.daily_study_target_min),
      },
      active: active ? {
        mode: active.mode,
        status: active.status,
        subject_id: active.subject_id === null ? null : Number(active.subject_id),
        subject_name: active.subject_name,
        subject_color: active.subject_color,
        topic_id: active.topic_id === null ? null : Number(active.topic_id),
        topic_title: active.topic_title,
      } : null,
      upcoming: upcoming.map((plan) => ({
        id: Number(plan.id),
        subject_id: Number(plan.subject_id),
        topic_id: plan.topic_id === null ? null : Number(plan.topic_id),
        planned_date: plan.planned_date,
        planned_min: Number(plan.planned_min),
        subject_name: plan.subject_name,
        topic_title: plan.topic_title,
        exam_id: plan.exam_id === null ? null : Number(plan.exam_id),
        exam_title: plan.exam_title,
      })),
      recent_subjects: recent.map((subject) => ({
        subject_id: Number(subject.subject_id),
        name: subject.name,
        color: subject.color,
        last_studied_at: subject.last_studied_at,
      })),
      subject_count: toNumber(subjectCountRows[0].count),
    });
  })
);

export default router;
