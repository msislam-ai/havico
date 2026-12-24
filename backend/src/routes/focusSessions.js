import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { elapsedSeconds, localDayUtcBounds, remainingSeconds, toIsoUtc } from '../services/focusTimer.js';
import { loadOwnedSubject, loadOwnedTopic } from '../services/study.js';
import { recordUserActivitySnapshot } from '../services/dashboardHistory.js';
import { processFocusSessionReward } from '../services/rewards.js';

const router = Router();
router.use(requireAuth);

const MODES = ['focus', 'short_break', 'long_break'];
const DURATION_PREFERENCES = {
  focus: { key: 'pomodoro_focus_min', max: 180 },
  short_break: { key: 'short_break_min', max: 60 },
  long_break: { key: 'long_break_min', max: 120 },
};

const startSchema = z
  .object({
    mode: z.enum(MODES).default('focus'),
    duration_minutes: z.number().int().min(1).max(180).optional(),
    title: z.string().trim().max(200).nullable().optional(),
    subject_id: z.number().int().positive().optional(),
    topic_id: z.number().int().positive().optional(),
    study_notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

const emptyBodySchema = z.object({}).strict().default({});
const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

function publicActive(row) {
  return {
    id: String(row.id),
    mode: row.mode,
    title: row.title,
    subject_id: row.subject_id === null ? null : Number(row.subject_id),
    topic_id: row.topic_id === null ? null : Number(row.topic_id),
    study_notes: row.study_notes,
    planned_seconds: Number(row.planned_seconds),
    status: row.status,
    started_at: toIsoUtc(row.started_at),
    paused_at: toIsoUtc(row.paused_at),
    paused_seconds: Number(row.paused_seconds),
    remaining_seconds: remainingSeconds(row),
  };
}

function publicSession(row) {
  return {
    id: row.id,
    mode: row.mode,
    title: row.title,
    subject_id: row.subject_id === null ? null : Number(row.subject_id),
    topic_id: row.topic_id === null ? null : Number(row.topic_id),
    study_notes: row.study_notes,
    planned_seconds: Number(row.planned_seconds),
    actual_seconds: Number(row.actual_seconds),
    status: row.status,
    started_at: toIsoUtc(row.started_at),
    ended_at: toIsoUtc(row.ended_at),
    created_at: toIsoUtc(row.created_at),
  };
}

async function selectActive(conn, userId, forUpdate = false) {
  const [rows] = await conn.execute(
    `SELECT id, user_id, mode, title, subject_id, topic_id, study_notes, planned_seconds, status, started_at, paused_at, paused_seconds,
            GREATEST(
              0,
              TIMESTAMPDIFF(SECOND, started_at, IF(status = 'paused', paused_at, UTC_TIMESTAMP())) - paused_seconds
            ) AS elapsed_seconds
     FROM focus_timer_state WHERE user_id = ?${forUpdate ? ' FOR UPDATE' : ''}`,
    [userId]
  );
  return rows[0] || null;
}

async function finishActive(conn, userId, active, status) {
  const actual = Math.min(Number(active.planned_seconds), elapsedSeconds(active));
  const [insert] = await conn.execute(
    `INSERT INTO focus_sessions
       (user_id, mode, title, planned_seconds, actual_seconds, status, started_at, ended_at, subject_id, topic_id, study_notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?, ?, ?)`,
    [
      userId,
      active.mode,
      active.title,
      active.planned_seconds,
      actual,
      status,
      active.started_at,
      active.subject_id,
      active.topic_id,
      active.study_notes,
    ]
  );
  await conn.execute('DELETE FROM focus_timer_state WHERE user_id = ?', [userId]);
  const [rows] = await conn.execute(
    'SELECT * FROM focus_sessions WHERE id = ? AND user_id = ?',
    [insert.insertId, userId]
  );
  return publicSession(rows[0]);
}

async function withTransaction(operation) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await operation(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

router.post(
  '/',
  validate(startSchema),
  asyncHandler(async (req, res) => {
    const { mode, duration_minutes, title, subject_id, topic_id, study_notes } = req.body;
    const setting = DURATION_PREFERENCES[mode];
    if (duration_minutes !== undefined && duration_minutes > setting.max) {
      throw badRequest(`Duration for ${mode.replace('_', ' ')} cannot exceed ${setting.max} minutes`);
    }
    if (mode !== 'focus' && (subject_id !== undefined || topic_id !== undefined || study_notes)) {
      throw badRequest('Study details can only be attached to a focus session');
    }
    if (topic_id !== undefined && subject_id === undefined) {
      throw badRequest('A subject is required when selecting a study topic');
    }

    let active;
    try {
      active = await withTransaction(async (conn) => {
        const [preferences] = await conn.execute(
          `SELECT \`${setting.key}\` AS duration_minutes FROM user_preferences WHERE user_id = ?`,
          [req.user.id]
        );
        if (!preferences[0]) throw notFound('Timer preferences not found');
        if (subject_id !== undefined) await loadOwnedSubject(conn, req.user.id, subject_id, true);
        if (topic_id !== undefined) await loadOwnedTopic(conn, req.user.id, topic_id, subject_id);
        const minutes = duration_minutes ?? Number(preferences[0].duration_minutes);
        await conn.execute(
          `INSERT INTO focus_timer_state
             (user_id, mode, title, subject_id, topic_id, study_notes, planned_seconds, started_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), 'running')`,
          [req.user.id, mode, title || null, subject_id ?? null, topic_id ?? null, study_notes ?? null, minutes * 60]
        );
        return selectActive(conn, req.user.id);
      });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw conflict('A focus timer is already active for this account');
      throw err;
    }
    if (!active) throw notFound('Active focus timer could not be loaded');
    res.status(201).json({ active: publicActive(active) });
  })
);

router.get(
  '/active',
  asyncHandler(async (req, res) => {
    const active = await selectActive(pool, req.user.id);
    res.json({ active: active ? publicActive(active) : null });
  })
);

router.post(
  '/active/pause',
  validate(emptyBodySchema),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (conn) => {
      const current = await selectActive(conn, req.user.id, true);
      if (!current) throw notFound('No active focus timer');
      if (current.status !== 'running') throw conflict('The focus timer is already paused');
      if (elapsedSeconds(current) >= Number(current.planned_seconds)) {
        return { active: null, session: await finishActive(conn, req.user.id, current, 'completed') };
      }
      await conn.execute(
        `UPDATE focus_timer_state SET status = 'paused', paused_at = UTC_TIMESTAMP()
         WHERE user_id = ?`,
        [req.user.id]
      );
      return { active: await selectActive(conn, req.user.id), session: null };
    });
    let rewards = null;
    if (result.session?.status === 'completed') {
      await recordUserActivitySnapshot(req.user.id, req.user.timezone);
      try {
        rewards = await processFocusSessionReward(req.user.id, req.user.timezone, result.session);
      } catch (err) {
        console.warn('[rewards] focus pause-complete reward skipped:', err.message);
      }
    }
    res.json({
      active: result.active ? publicActive(result.active) : null,
      session: result.session,
      ...(rewards ? { rewards } : {}),
    });
  })
);

router.post(
  '/active/resume',
  validate(emptyBodySchema),
  asyncHandler(async (req, res) => {
    const active = await withTransaction(async (conn) => {
      const current = await selectActive(conn, req.user.id, true);
      if (!current) throw notFound('No active focus timer');
      if (current.status !== 'paused') throw conflict('The focus timer is not paused');
      await conn.execute(
        `UPDATE focus_timer_state
         SET status = 'running',
             paused_seconds = paused_seconds + TIMESTAMPDIFF(SECOND, paused_at, UTC_TIMESTAMP()),
             paused_at = NULL
         WHERE user_id = ?`,
        [req.user.id]
      );
      return selectActive(conn, req.user.id);
    });
    if (!active) throw notFound('No active focus timer');
    res.json({ active: publicActive(active) });
  })
);

router.post(
  '/active/complete',
  validate(emptyBodySchema),
  asyncHandler(async (req, res) => {
    const session = await withTransaction(async (conn) => {
      const active = await selectActive(conn, req.user.id, true);
      if (!active) throw notFound('No active focus timer');
      return finishActive(conn, req.user.id, active, 'completed');
    });
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    let rewards = null;
    try {
      rewards = await processFocusSessionReward(req.user.id, req.user.timezone, session);
    } catch (err) {
      console.warn('[rewards] focus complete reward skipped:', err.message);
    }
    res.json(rewards ? { session, rewards } : { session });
  })
);

router.post(
  '/active/cancel',
  validate(emptyBodySchema),
  asyncHandler(async (req, res) => {
    const session = await withTransaction(async (conn) => {
      const active = await selectActive(conn, req.user.id, true);
      if (!active) throw notFound('No active focus timer');
      const status = active.status === 'running' && elapsedSeconds(active) >= Number(active.planned_seconds)
        ? 'completed'
        : 'abandoned';
      return finishActive(conn, req.user.id, active, status);
    });
    let rewards = null;
    if (session?.status === 'completed') {
      await recordUserActivitySnapshot(req.user.id, req.user.timezone);
      try {
        rewards = await processFocusSessionReward(req.user.id, req.user.timezone, session);
      } catch (err) {
        console.warn('[rewards] focus cancel-complete reward skipped:', err.message);
      }
    }
    res.json(rewards ? { session, rewards } : { session });
  })
);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const sessions = await query(
      `SELECT * FROM focus_sessions WHERE user_id = ? ORDER BY started_at DESC, id DESC LIMIT ${toSqlLimit(parsed.data.limit, 20)}`,
      [req.user.id]
    );
    res.json({ sessions: sessions.map(publicSession) });
  })
);

router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const { start, end, date } = localDayUtcBounds(req.user.timezone);
    const [stats] = await query(
      `SELECT
         COUNT(*) AS completed_sessions,
         COALESCE(SUM(actual_seconds), 0) AS focus_seconds
       FROM focus_sessions
       WHERE user_id = ? AND mode = 'focus' AND status = 'completed'
         AND started_at >= ? AND started_at < ?`,
      [req.user.id, start, end]
    );
    const [cycle] = await query(
      `SELECT COUNT(*) AS sessions_since_long_break
       FROM focus_sessions
       WHERE user_id = ? AND mode = 'focus' AND status = 'completed'
         AND id > COALESCE(
           (SELECT MAX(id) FROM focus_sessions
            WHERE user_id = ? AND mode = 'long_break' AND status = 'completed'),
           0
         )`,
      [req.user.id, req.user.id]
    );
    const [preferences] = await query(
      'SELECT daily_focus_target_min, long_break_every FROM user_preferences WHERE user_id = ?',
      [req.user.id]
    );
    res.json({
      date,
      completed_sessions: Number(stats.completed_sessions),
      focus_seconds: Number(stats.focus_seconds),
      daily_target_seconds: Number(preferences?.daily_focus_target_min || 120) * 60,
      sessions_since_long_break: Number(cycle.sessions_since_long_break),
      long_break_every: Number(preferences?.long_break_every || 4),
    });
  })
);

export default router;
