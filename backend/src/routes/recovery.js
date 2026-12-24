import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { addDays, isDateString, localDateInZone } from '../services/habits.js';
import { calculateAttemptProgress } from '../services/recovery.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { processRecoveryReward } from '../services/rewards.js';

const router = Router();
router.use(requireAuth);

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isDateString, 'Enter a valid date');
const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const optionalText = (max) => z.string().trim().max(max).nullable().optional();

const challengeFields = {
  name: z.string().trim().min(1).max(160),
  description: optionalText(5000),
  category: optionalText(60),
  motivation: optionalText(2000),
  target_days: z.number().int().min(1).max(3650),
};

const createSchema = z.object({
  ...challengeFields,
  description: challengeFields.description.default(null),
  category: challengeFields.category.default(null),
  motivation: challengeFields.motivation.default(null),
  target_days: challengeFields.target_days.default(30),
  start_date: dateSchema.optional(),
}).strict();

const updateSchema = z.object(challengeFields)
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

const listQuerySchema = z.object({ include_archived: z.enum(['true', 'false']).default('false') }).strict();
const resetSchema = z.object({ confirmed: z.literal(true) }).strict();
const noteSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  date: dateSchema.optional(),
}).strict();
const updateNoteSchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
const milestoneSchema = z.object({
  day_number: z.number().int().min(1).max(3650),
  label: z.string().trim().min(1).max(100),
}).strict();
const updateMilestoneSchema = milestoneSchema.partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

const DEFAULT_MILESTONES = [
  [1, 'Day 1'],
  [3, 'Day 3'],
  [7, 'Day 7'],
  [14, 'Day 14'],
  [30, 'Day 30'],
  [60, 'Day 60'],
  [90, 'Day 90'],
];

async function transaction(callback) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await callback(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function loadOwnedChallenge(userId, challengeId, executor = pool, lock = false) {
  const [rows] = await executor.execute(
    `SELECT * FROM recovery_challenges WHERE id = ? AND user_id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [challengeId, userId]
  );
  if (!rows[0]) throw notFound('Challenge not found');
  return rows[0];
}

async function loadCurrentAttempt(userId, challenge, executor = pool, lock = false) {
  const [rows] = await executor.execute(
    `SELECT * FROM recovery_attempts
     WHERE challenge_id = ? AND user_id = ? AND attempt_number = ?
     LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [challenge.id, userId, challenge.attempt]
  );
  if (!rows[0]) throw new Error('Recovery challenge has no current attempt');
  return rows[0];
}

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = String(row[key]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
}

async function loadSummaries(userId, today, includeArchived = false) {
  const [challenges, attempts, logs, pauses, milestones] = await Promise.all([
    query(
      `SELECT c.*, a.id AS current_attempt_id
       FROM recovery_challenges c
       LEFT JOIN recovery_attempts a
         ON a.challenge_id = c.id AND a.user_id = c.user_id AND a.attempt_number = c.attempt
       WHERE c.user_id = ?${includeArchived ? '' : " AND c.status <> 'archived'"}
       ORDER BY FIELD(c.status, 'active', 'paused', 'completed', 'archived'), c.updated_at DESC, c.id DESC`,
      [userId]
    ),
    query(
      `SELECT id, challenge_id, attempt_number, start_date, target_days, status, completed_at, ended_at
       FROM recovery_attempts WHERE user_id = ? ORDER BY challenge_id, attempt_number DESC`,
      [userId]
    ),
    query(
      `SELECT id, challenge_id, attempt_id, log_date, type, journal, created_at
       FROM recovery_logs WHERE user_id = ? ORDER BY log_date DESC, id DESC`,
      [userId]
    ),
    query(
      `SELECT attempt_id, paused_on, resumed_on
       FROM recovery_attempt_pauses WHERE user_id = ? ORDER BY paused_on`,
      [userId]
    ),
    query(
      `SELECT id, challenge_id, day_number, label
       FROM recovery_milestones WHERE user_id = ? ORDER BY day_number, id`,
      [userId]
    ),
  ]);
  const attemptsByChallenge = groupBy(attempts, 'challenge_id');
  const logsByAttempt = groupBy(logs.filter((log) => log.attempt_id), 'attempt_id');
  const logsByChallenge = groupBy(logs, 'challenge_id');
  const pausesByAttempt = groupBy(pauses, 'attempt_id');
  const milestonesByChallenge = groupBy(milestones, 'challenge_id');

  return challenges.map((challenge) => {
    const challengeAttempts = attemptsByChallenge.get(String(challenge.id)) || [];
    const currentAttempt = challengeAttempts.find((attempt) => String(attempt.id) === String(challenge.current_attempt_id));
    if (!currentAttempt) throw new Error('Recovery challenge has no current attempt');

    const attemptDetails = challengeAttempts.map((attempt) => {
      const attemptPauses = pausesByAttempt.get(String(attempt.id)) || [];
      const attemptLogs = logsByAttempt.get(String(attempt.id)) || [];
      const lastSetback = attemptLogs
        .filter((log) => log.type === 'relapse')
        .reduce((latest, log) => (!latest || log.log_date > latest ? log.log_date : latest), null);
      const checkIns = attemptLogs
        .filter((log) => log.type === 'checkin' && (!lastSetback || log.log_date < lastSetback))
        .map((log) => log.log_date);
      const progress = calculateAttemptProgress(attempt, checkIns, attemptPauses, today);
      return {
        ...attempt,
        id: String(attempt.id),
        attempt_number: Number(attempt.attempt_number),
        target_days: Number(attempt.target_days),
        stats: { ...progress, checked_in_today: checkIns.includes(today) },
      };
    });
    const currentDetails = attemptDetails.find((attempt) => attempt.id === String(currentAttempt.id));
    const challengeMilestones = (milestonesByChallenge.get(String(challenge.id)) || []).map((milestone) => ({
      ...milestone,
      id: String(milestone.id),
      day_number: Number(milestone.day_number),
      completed: currentDetails.stats.days_completed >= Number(milestone.day_number),
    }));
    const stats = {
      ...currentDetails.stats,
      longest_streak: Math.max(0, ...attemptDetails.map((attempt) => attempt.stats.longest_streak)),
    };
    const nextMilestone = challengeMilestones.find((milestone) => !milestone.completed) || null;

    return {
      challenge: {
        id: String(challenge.id),
        name: challenge.name,
        description: challenge.description,
        category: challenge.category,
        motivation: challenge.motivation,
        status: challenge.status,
        attempt: Number(challenge.attempt),
        created_at: challenge.created_at,
        updated_at: challenge.updated_at,
        current_attempt: currentDetails,
        stats,
        milestones: challengeMilestones,
        next_milestone: nextMilestone,
      },
      attempts: attemptDetails,
      activity: (logsByChallenge.get(String(challenge.id)) || []).map((log) => ({
        ...log,
        id: String(log.id),
        attempt_id: log.attempt_id === null ? null : String(log.attempt_id),
      })),
    };
  });
}

function publicChallenge(item) {
  return item.challenge;
}

async function addDefaultMilestones(executor, userId, challengeId, targetDays) {
  for (const [dayNumber, label] of DEFAULT_MILESTONES) {
    if (dayNumber > targetDays) continue;
    await executor.execute(
      'INSERT INTO recovery_milestones (user_id, challenge_id, day_number, label) VALUES (?, ?, ?, ?)',
      [userId, challengeId, dayNumber, label]
    );
  }
}

async function loadNote(userId, challengeId, noteId) {
  const [rows] = await pool.execute(
    `SELECT id, challenge_id, attempt_id, note_date, body, created_at, updated_at
     FROM recovery_notes WHERE id = ? AND challenge_id = ? AND user_id = ? LIMIT 1`,
    [noteId, challengeId, userId]
  );
  if (!rows[0]) throw notFound('Note not found');
  return rows[0];
}

async function loadMilestone(userId, challengeId, milestoneId) {
  const [rows] = await pool.execute(
    `SELECT id, challenge_id, day_number, label
     FROM recovery_milestones WHERE id = ? AND challenge_id = ? AND user_id = ? LIMIT 1`,
    [milestoneId, challengeId, userId]
  );
  if (!rows[0]) throw notFound('Milestone not found');
  return rows[0];
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const today = localDateInZone(new Date(), req.user.timezone);
    const items = await loadSummaries(req.user.id, today, parsed.data.include_archived === 'true');
    res.json({ date: today, challenges: items.map(publicChallenge) });
  })
);

router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const items = await loadSummaries(req.user.id, today);
    const active = items
      .filter(({ challenge }) => ['active', 'paused'].includes(challenge.status))
      .map(({ challenge }) => ({
        id: challenge.id,
        name: challenge.name,
        category: challenge.category,
        status: challenge.status,
        days_completed: challenge.stats.days_completed,
        days_remaining: challenge.stats.days_remaining,
        current_streak: challenge.stats.current_streak,
        checked_in_today: challenge.stats.checked_in_today,
        completion_percentage: challenge.stats.completion_percentage,
        target_date: challenge.stats.target_date,
        next_milestone: challenge.next_milestone,
      }));
    res.json({
      date: today,
      active_challenges: active,
      active_count: active.length,
      overall_progress: active.length
        ? Math.round(active.reduce((sum, item) => sum + item.completion_percentage, 0) / active.length)
        : 0,
      longest_current_streak: Math.max(0, ...active.map((item) => item.current_streak)),
      upcoming_milestones: active
        .filter((item) => item.next_milestone)
        .map((item) => ({
          challenge_id: item.id,
          challenge_name: item.name,
          ...item.next_milestone,
        })),
    });
  })
);

router.post(
  '/',
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const startDate = req.body.start_date || today;
    if (startDate > today) throw badRequest('A challenge cannot start in the future');
    const createdId = await transaction(async (conn) => {
      const [result] = await conn.execute(
        `INSERT INTO recovery_challenges
           (user_id, name, description, category, motivation, start_date, target_days, status, attempt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 1)`,
        [
          req.user.id, req.body.name, req.body.description, req.body.category, req.body.motivation,
          startDate, req.body.target_days,
        ]
      );
      await conn.execute(
        `INSERT INTO recovery_attempts
           (user_id, challenge_id, attempt_number, start_date, target_days, status)
         VALUES (?, ?, 1, ?, ?, 'active')`,
        [req.user.id, result.insertId, startDate, req.body.target_days]
      );
      await addDefaultMilestones(conn, req.user.id, result.insertId, req.body.target_days);
      return result.insertId;
    });
    const item = (await loadSummaries(req.user.id, today))
      .find(({ challenge }) => challenge.id === String(createdId));
    if (!item) throw new Error('Created recovery challenge could not be loaded');
    res.status(201).json({ challenge: item.challenge, id: String(createdId) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    await loadOwnedChallenge(req.user.id, challengeId);
    const today = localDateInZone(new Date(), req.user.timezone);
    const items = await loadSummaries(req.user.id, today, true);
    const item = items.find(({ challenge }) => challenge.id === challengeId);
    if (!item) throw notFound('Challenge not found');
    const notes = await query(
      `SELECT id, attempt_id, note_date, body, created_at, updated_at
       FROM recovery_notes WHERE challenge_id = ? AND user_id = ?
       ORDER BY note_date DESC, id DESC`,
      [challengeId, req.user.id]
    );
    res.json({
      challenge: item.challenge,
      attempts: item.attempts,
      activity: item.activity,
      notes: notes.map((note) => ({ ...note, id: String(note.id), attempt_id: String(note.attempt_id) })),
    });
  })
);

router.patch(
  '/:id',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (challenge.status === 'archived') throw conflict('Archived challenges cannot be edited');
      const next = {
        name: req.body.name ?? challenge.name,
        description: req.body.description === undefined ? challenge.description : req.body.description,
        category: req.body.category === undefined ? challenge.category : req.body.category,
        motivation: req.body.motivation === undefined ? challenge.motivation : req.body.motivation,
        target_days: req.body.target_days ?? Number(challenge.target_days),
      };
      const [milestones] = await conn.execute(
        'SELECT MAX(day_number) AS max_day FROM recovery_milestones WHERE challenge_id = ? AND user_id = ?',
        [challengeId, req.user.id]
      );
      if (Number(milestones[0]?.max_day || 0) > next.target_days) {
        throw badRequest('Remove milestones beyond the new challenge duration first');
      }
      await conn.execute(
        `UPDATE recovery_challenges
         SET name = ?, description = ?, category = ?, motivation = ?, target_days = ?
         WHERE id = ? AND user_id = ?`,
        [next.name, next.description, next.category, next.motivation, next.target_days, challengeId, req.user.id]
      );
      if (['active', 'paused'].includes(challenge.status)) {
        await conn.execute(
          `UPDATE recovery_attempts SET target_days = ?
           WHERE challenge_id = ? AND user_id = ? AND attempt_number = ? AND status IN ('active','paused')`,
          [next.target_days, challengeId, req.user.id, challenge.attempt]
        );
      }
    });
    const today = localDateInZone(new Date(), req.user.timezone);
    const item = (await loadSummaries(req.user.id, today, true)).find(({ challenge: row }) => row.id === challengeId);
    res.json({ challenge: item.challenge });
  })
);

router.post(
  '/:id/check-ins',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ date: dateSchema.optional() }).strict().safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const challengeId = idSchema.parse(req.params.id);
    const today = localDateInZone(new Date(), req.user.timezone);
    const logDate = parsed.data.date || today;
    if (logDate > today) throw badRequest('Future check-ins are not allowed');

    const rewardMeta = await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (challenge.status !== 'active') throw conflict('Only active challenges can be checked in');
      const attempt = await loadCurrentAttempt(req.user.id, challenge, conn, true);
      if (logDate < attempt.start_date) throw badRequest('Check-ins cannot be added before this attempt started');
      const [paused] = await conn.execute(
        `SELECT id FROM recovery_attempt_pauses
         WHERE attempt_id = ? AND paused_on <= ? AND (resumed_on IS NULL OR resumed_on > ?)
         LIMIT 1`,
        [attempt.id, logDate, logDate]
      );
      if (paused.length) throw conflict('A paused day cannot be checked in');
      const [existing] = await conn.execute(
        `SELECT id FROM recovery_logs
         WHERE user_id = ? AND attempt_id = ? AND log_date = ? AND type = 'checkin'
         LIMIT 1`,
        [req.user.id, attempt.id, logDate]
      );
      if (existing.length) throw conflict('This day is already checked in');
      await conn.execute(
        `INSERT INTO recovery_logs (user_id, challenge_id, attempt_id, log_date, type)
         VALUES (?, ?, ?, ?, 'checkin')`,
        [req.user.id, challengeId, attempt.id, logDate]
      );
      return { attemptId: String(attempt.id), title: challenge.title };
    });
    let rewards = null;
    try {
      rewards = await processRecoveryReward(req.user.id, req.user.timezone, 'checkin', {
        challengeId,
        attemptId: rewardMeta.attemptId,
        title: rewardMeta.title,
        logDate,
      });
    } catch (err) {
      console.warn('[rewards] recovery check-in reward skipped:', err.message);
    }
    const payload = { check_in: { challenge_id: challengeId, date: logDate } };
    res.status(201).json(rewards ? { ...payload, rewards } : payload);
  })
);

router.post(
  '/:id/pause',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const today = localDateInZone(new Date(), req.user.timezone);
    await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (challenge.status !== 'active') throw conflict('Only active challenges can be paused');
      const attempt = await loadCurrentAttempt(req.user.id, challenge, conn, true);
      await conn.execute(
        'INSERT INTO recovery_attempt_pauses (user_id, attempt_id, paused_on) VALUES (?, ?, ?)',
        [req.user.id, attempt.id, today]
      );
      await conn.execute(
        `UPDATE recovery_attempts SET status = 'paused' WHERE id = ? AND user_id = ?`,
        [attempt.id, req.user.id]
      );
      await conn.execute(
        `UPDATE recovery_challenges SET status = 'paused' WHERE id = ? AND user_id = ?`,
        [challengeId, req.user.id]
      );
    });
    res.json({ status: 'paused' });
  })
);

router.post(
  '/:id/resume',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const today = localDateInZone(new Date(), req.user.timezone);
    await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (challenge.status !== 'paused') throw conflict('Only paused challenges can be resumed');
      const attempt = await loadCurrentAttempt(req.user.id, challenge, conn, true);
      const [pauses] = await conn.execute(
        `SELECT id, paused_on FROM recovery_attempt_pauses
         WHERE user_id = ? AND attempt_id = ? AND resumed_on IS NULL
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [req.user.id, attempt.id]
      );
      if (!pauses[0]) throw new Error('Paused challenge has no open pause interval');
      await conn.execute(
        'UPDATE recovery_attempt_pauses SET resumed_on = ? WHERE id = ? AND user_id = ?',
        [today, pauses[0].id, req.user.id]
      );
      await conn.execute(
        `UPDATE recovery_attempts SET status = 'active' WHERE id = ? AND user_id = ?`,
        [attempt.id, req.user.id]
      );
      await conn.execute(
        `UPDATE recovery_challenges SET status = 'active' WHERE id = ? AND user_id = ?`,
        [challengeId, req.user.id]
      );
    });
    res.json({ status: 'active' });
  })
);

router.post(
  '/:id/complete',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const rewardMeta = await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (challenge.status !== 'active') throw conflict('Only active challenges can be completed');
      const attempt = await loadCurrentAttempt(req.user.id, challenge, conn, true);
      const [progress] = await conn.execute(
        `SELECT COUNT(DISTINCT log_date) AS completed_days
         FROM recovery_logs
         WHERE user_id = ? AND challenge_id = ? AND attempt_id = ? AND type = 'checkin'`,
        [req.user.id, challengeId, attempt.id]
      );
      if (Number(progress[0].completed_days) < Number(attempt.target_days)) {
        throw conflict('Complete all target check-in days before completing this challenge');
      }
      await conn.execute(
        `UPDATE recovery_attempts
         SET status = 'completed', completed_at = UTC_TIMESTAMP(), ended_at = UTC_TIMESTAMP()
         WHERE id = ? AND user_id = ?`,
        [attempt.id, req.user.id]
      );
      await conn.execute(
        `UPDATE recovery_challenges
         SET status = 'completed', completed_at = UTC_TIMESTAMP()
         WHERE id = ? AND user_id = ?`,
        [challengeId, req.user.id]
      );
      return { attemptId: String(attempt.id), title: challenge.title };
    });
    let rewards = null;
    try {
      rewards = await processRecoveryReward(req.user.id, req.user.timezone, 'complete', {
        challengeId,
        attemptId: rewardMeta.attemptId,
        title: rewardMeta.title,
      });
    } catch (err) {
      console.warn('[rewards] recovery complete reward skipped:', err.message);
    }
    res.json(rewards ? { status: 'completed', rewards } : { status: 'completed' });
  })
);

router.post(
  '/:id/reset',
  validate(resetSchema),
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const today = localDateInZone(new Date(), req.user.timezone);
    const nextAttemptNumber = await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (!['active', 'paused'].includes(challenge.status)) {
        throw conflict('Only active or paused challenges can be restarted');
      }
      const attempt = await loadCurrentAttempt(req.user.id, challenge, conn, true);
      if (Number(attempt.attempt_number) >= 65535) throw conflict('This challenge has reached its attempt limit');
      await conn.execute(
        `UPDATE recovery_attempts
         SET status = 'reset', ended_at = UTC_TIMESTAMP()
         WHERE id = ? AND user_id = ?`,
        [attempt.id, req.user.id]
      );
      await conn.execute(
        `UPDATE recovery_attempt_pauses SET resumed_on = ?
         WHERE user_id = ? AND attempt_id = ? AND resumed_on IS NULL`,
        [today, req.user.id, attempt.id]
      );
      await conn.execute(
        `INSERT INTO recovery_logs (user_id, challenge_id, attempt_id, log_date, type)
         VALUES (?, ?, ?, ?, 'relapse')`,
        [req.user.id, challengeId, attempt.id, today]
      );
      const next = Number(attempt.attempt_number) + 1;
      await conn.execute(
        `INSERT INTO recovery_attempts
           (user_id, challenge_id, attempt_number, start_date, target_days, status)
         VALUES (?, ?, ?, ?, ?, 'active')`,
        [req.user.id, challengeId, next, today, challenge.target_days]
      );
      await conn.execute(
        `UPDATE recovery_challenges
         SET attempt = ?, start_date = ?, status = 'active', completed_at = NULL
         WHERE id = ? AND user_id = ?`,
        [next, today, challengeId, req.user.id]
      );
      return next;
    });
    res.status(201).json({ status: 'active', attempt: nextAttemptNumber, start_date: today });
  })
);

router.post(
  '/:id/archive',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const today = localDateInZone(new Date(), req.user.timezone);
    await transaction(async (conn) => {
      const challenge = await loadOwnedChallenge(req.user.id, challengeId, conn, true);
      if (challenge.status === 'archived') throw conflict('Challenge is already archived');
      const attempt = await loadCurrentAttempt(req.user.id, challenge, conn, true);
      if (['active', 'paused'].includes(attempt.status)) {
        await conn.execute(
          `UPDATE recovery_attempts SET status = 'archived', ended_at = UTC_TIMESTAMP()
           WHERE id = ? AND user_id = ?`,
          [attempt.id, req.user.id]
        );
        await conn.execute(
          `UPDATE recovery_attempt_pauses SET resumed_on = ?
           WHERE user_id = ? AND attempt_id = ? AND resumed_on IS NULL`,
          [today, req.user.id, attempt.id]
        );
      }
      await conn.execute(
        `UPDATE recovery_challenges SET status = 'archived' WHERE id = ? AND user_id = ?`,
        [challengeId, req.user.id]
      );
    });
    res.json({ status: 'archived' });
  })
);

router.post(
  '/:id/milestones',
  validate(milestoneSchema),
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const challenge = await loadOwnedChallenge(req.user.id, challengeId);
    if (challenge.status === 'archived') throw conflict('Archived challenges cannot be changed');
    if (req.body.day_number > Number(challenge.target_days)) {
      throw badRequest('A milestone cannot exceed the challenge duration');
    }
    try {
      const [result] = await pool.execute(
        `INSERT INTO recovery_milestones (user_id, challenge_id, day_number, label)
         VALUES (?, ?, ?, ?)`,
        [req.user.id, challengeId, req.body.day_number, req.body.label]
      );
      res.status(201).json({
        milestone: { id: String(result.insertId), ...req.body, completed: false },
      });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw conflict('A milestone already exists for that day');
      throw err;
    }
  })
);

router.patch(
  '/:id/milestones/:milestoneId',
  validate(updateMilestoneSchema),
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const milestoneId = idSchema.parse(req.params.milestoneId);
    const challenge = await loadOwnedChallenge(req.user.id, challengeId);
    if (challenge.status === 'archived') throw conflict('Archived challenges cannot be changed');
    const milestone = await loadMilestone(req.user.id, challengeId, milestoneId);
    const dayNumber = req.body.day_number ?? Number(milestone.day_number);
    const label = req.body.label ?? milestone.label;
    if (dayNumber > Number(challenge.target_days)) {
      throw badRequest('A milestone cannot exceed the challenge duration');
    }
    try {
      await pool.execute(
        `UPDATE recovery_milestones SET day_number = ?, label = ?
         WHERE id = ? AND challenge_id = ? AND user_id = ?`,
        [dayNumber, label, milestoneId, challengeId, req.user.id]
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw conflict('A milestone already exists for that day');
      throw err;
    }
    res.json({ milestone: { id: milestoneId, day_number: dayNumber, label } });
  })
);

router.delete(
  '/:id/milestones/:milestoneId',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const milestoneId = idSchema.parse(req.params.milestoneId);
    const challenge = await loadOwnedChallenge(req.user.id, challengeId);
    if (challenge.status === 'archived') throw conflict('Archived challenges cannot be changed');
    await loadMilestone(req.user.id, challengeId, milestoneId);
    await pool.execute(
      'DELETE FROM recovery_milestones WHERE id = ? AND challenge_id = ? AND user_id = ?',
      [milestoneId, challengeId, req.user.id]
    );
    res.status(204).end();
  })
);

router.post(
  '/:id/notes',
  validate(noteSchema),
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const challenge = await loadOwnedChallenge(req.user.id, challengeId);
    const attempt = await loadCurrentAttempt(req.user.id, challenge);
    const today = localDateInZone(new Date(), req.user.timezone);
    const noteDate = req.body.date || today;
    if (noteDate > today || noteDate < attempt.start_date) {
      throw badRequest('Note date must be within this attempt and not in the future');
    }
    const [result] = await pool.execute(
      `INSERT INTO recovery_notes (user_id, challenge_id, attempt_id, note_date, body)
       VALUES (?, ?, ?, ?, ?)`,
      [req.user.id, challengeId, attempt.id, noteDate, req.body.body]
    );
    res.status(201).json({
      note: { id: String(result.insertId), attempt_id: String(attempt.id), note_date: noteDate, body: req.body.body },
    });
  })
);

router.patch(
  '/:id/notes/:noteId',
  validate(updateNoteSchema),
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const noteId = idSchema.parse(req.params.noteId);
    await loadNote(req.user.id, challengeId, noteId);
    await pool.execute(
      'UPDATE recovery_notes SET body = ? WHERE id = ? AND challenge_id = ? AND user_id = ?',
      [req.body.body, noteId, challengeId, req.user.id]
    );
    res.json({ note: await loadNote(req.user.id, challengeId, noteId) });
  })
);

router.delete(
  '/:id/notes/:noteId',
  asyncHandler(async (req, res) => {
    const challengeId = idSchema.parse(req.params.id);
    const noteId = idSchema.parse(req.params.noteId);
    await loadNote(req.user.id, challengeId, noteId);
    await pool.execute(
      'DELETE FROM recovery_notes WHERE id = ? AND challenge_id = ? AND user_id = ?',
      [noteId, challengeId, req.user.id]
    );
    res.status(204).end();
  })
);

export default router;
