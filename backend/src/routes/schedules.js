import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { getCalendarItems } from '../services/calendarData.js';
import {
  addLocalDays,
  epochToZonedParts,
  expandScheduleOccurrences,
  findOverlaps,
  localDateInZone,
  sqlUtcToEpoch,
  zonedDateTimeToEpoch,
} from '../services/scheduler.js';

const router = Router();
router.use(requireAuth);

const CATEGORIES = ['study', 'university', 'work', 'exercise', 'personal', 'sleep', 'other'];
const RECURRENCES = ['none', 'daily', 'weekly', 'monthly'];
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const scheduleSchema = z.object({
  title: z.string().trim().min(1).max(200),
  category: z.enum(CATEGORIES),
  start_time: timeSchema,
  end_time: timeSchema,
  recurrence_unit: z.enum(RECURRENCES),
  recurrence_interval: z.number().int().min(1).max(366).default(1),
  target_days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  date: dateSchema.nullable().default(null),
  active_from: dateSchema.nullable().default(null),
  active_until: dateSchema.nullable().default(null),
  remind_before_min: z.number().int().min(0).max(10080).nullable().default(null),
  notes: z.string().trim().max(500).nullable(),
  allow_conflicts: z.boolean().default(false),
}).strict().superRefine((data, ctx) => {
  if (data.recurrence_unit === 'none' && !data.date) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['date'], message: 'Choose a date for a one-time routine' });
  }
  if (data.recurrence_unit !== 'none' && !data.active_from) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['active_from'], message: 'Choose when this routine starts' });
  }
  if (data.recurrence_unit === 'weekly' && data.target_days.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['target_days'], message: 'Select at least one weekday' });
  }
  if (data.active_until && data.active_from && data.active_until < data.active_from) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['active_until'], message: 'End date must be on or after start date' });
  }
  if (new Set(data.target_days).size !== data.target_days.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['target_days'], message: 'Target weekdays must not contain duplicates' });
  }
});

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid schedule ID');
const occurrenceSchema = z.object({ status: z.enum(['completed', 'skipped']) }).strict();
const emptyBodySchema = z.object({}).strict().default({});

function scheduleRecord(data, timeZone) {
  const anchor = data.recurrence_unit === 'none' ? data.date : data.active_from;
  const endDate = data.end_time <= data.start_time ? addLocalDays(anchor, 1) : anchor;
  try {
    zonedDateTimeToEpoch(anchor, data.start_time, timeZone);
    zonedDateTimeToEpoch(endDate, data.end_time, timeZone);
  } catch (err) {
    if (err instanceof RangeError) throw badRequest(err.message);
    throw err;
  }
  const mask = data.recurrence_unit === 'weekly'
    ? data.target_days.reduce((bits, day) => bits | (1 << day), 0)
    : null;
  return {
    ...data,
    date: data.recurrence_unit === 'none' ? data.date : null,
    active_from: data.recurrence_unit === 'none' ? null : data.active_from,
    active_until: data.recurrence_unit === 'none' ? null : data.active_until,
    days_of_week: mask,
    recurrence_interval: data.recurrence_unit === 'none' ? 1 : data.recurrence_interval,
  };
}

function publicSchedule(row) {
  const mask = Number(row.days_of_week || 0);
  return {
    id: String(row.id),
    title: row.title,
    category: row.category,
    start_time: String(row.start_time).slice(0, 5),
    end_time: String(row.end_time).slice(0, 5),
    date: row.date,
    recurrence_unit: row.recurrence_unit || (row.date ? 'none' : row.days_of_week ? 'weekly' : 'none'),
    recurrence_interval: Number(row.recurrence_interval || 1),
    target_days: Array.from({ length: 7 }, (_, day) => day).filter((day) => mask & (1 << day)),
    active_from: row.active_from,
    active_until: row.active_until,
    remind_before_min: row.remind_before_min === null ? null : Number(row.remind_before_min),
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function loadOwnedSchedule(userId, scheduleId) {
  const [schedule] = await query('SELECT * FROM schedules WHERE id = ? AND user_id = ? LIMIT 1', [scheduleId, userId]);
  if (!schedule) throw notFound('Routine not found');
  return schedule;
}

function conflictWindow(record, timeZone) {
  const anchor = record.date || record.active_from;
  const today = localDateInZone(new Date(), timeZone);
  const from = record.recurrence_unit === 'none' || anchor >= today ? anchor : today;
  const horizon = addLocalDays(from, record.recurrence_unit === 'none' ? 0 : 365);
  const to = record.active_until && record.active_until < horizon ? record.active_until : horizon;
  return { from, to: to < from ? from : to };
}

async function verifyNoConflicts(userId, timeZone, record, { excludeScheduleId, allowConflicts }) {
  if (allowConflicts) return;
  const window = conflictWindow(record, timeZone);
  const existing = (await getCalendarItems(userId, timeZone, window.from, window.to))
    .filter((item) => !item.read_only && item.source_id !== String(excludeScheduleId || ''));
  const candidates = expandScheduleOccurrences(
    { ...record, id: excludeScheduleId || 'draft' },
    window.from,
    window.to,
    timeZone
  );
  const conflicts = findOverlaps(candidates, existing);
  if (conflicts.length) throw conflict('This routine overlaps another scheduled item', { conflicts });
}

async function insertSchedule(userId, record) {
  const [result] = await pool.execute(
    `INSERT INTO schedules
       (user_id, title, category, start_time, end_time, date, days_of_week, recurrence_unit,
        recurrence_interval, active_from, active_until, remind_before_min, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId, record.title, record.category, record.start_time, record.end_time, record.date,
      record.days_of_week, record.recurrence_unit, record.recurrence_interval,
      record.active_from, record.active_until, record.remind_before_min, record.notes,
    ]
  );
  return result.insertId;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const schedules = await query('SELECT * FROM schedules WHERE user_id = ? ORDER BY created_at DESC, id DESC', [req.user.id]);
    res.json({ schedules: schedules.map(publicSchedule) });
  })
);

router.post(
  '/',
  validate(scheduleSchema),
  asyncHandler(async (req, res) => {
    const record = scheduleRecord(req.body, req.user.timezone);
    await verifyNoConflicts(req.user.id, req.user.timezone, record, { allowConflicts: req.body.allow_conflicts });
    const scheduleId = await insertSchedule(req.user.id, record);
    const schedule = await loadOwnedSchedule(req.user.id, scheduleId);
    res.status(201).json({ schedule: publicSchedule(schedule) });
  })
);

router.post(
  '/:id/occurrences/:date',
  validate(occurrenceSchema),
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    const date = dateSchema.parse(req.params.date);
    const schedule = await loadOwnedSchedule(req.user.id, scheduleId);
    const occurrence = expandScheduleOccurrences(schedule, date, date, req.user.timezone);
    if (!occurrence.length) throw notFound('Routine occurrence not found');
    const today = epochToZonedParts(Date.now(), req.user.timezone).date;
    if (req.body.status === 'completed' && date > today) throw badRequest('Future routines cannot be marked complete');
    await pool.execute(
      `INSERT INTO schedule_occurrences (user_id, schedule_id, occurrence_date, status)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status)`,
      [req.user.id, scheduleId, date, req.body.status]
    );
    if (req.body.status !== 'scheduled') {
      await pool.execute(
        `UPDATE reminder_jobs SET status = 'cancelled', locked_until = NULL
         WHERE user_id = ? AND source_type = 'schedule' AND source_id = ? AND occurrence_key = ?
           AND status IN ('pending','processing')`,
        [req.user.id, scheduleId, date]
      );
    }
    res.json({ occurrence: { schedule_id: scheduleId, date, status: req.body.status } });
  })
);

router.delete(
  '/:id/occurrences/:date',
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    const date = dateSchema.parse(req.params.date);
    await loadOwnedSchedule(req.user.id, scheduleId);
    await pool.execute(
      'DELETE FROM schedule_occurrences WHERE user_id = ? AND schedule_id = ? AND occurrence_date = ?',
      [req.user.id, scheduleId, date]
    );
    res.status(204).end();
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    const schedule = await loadOwnedSchedule(req.user.id, scheduleId);
    res.json({ schedule: publicSchedule(schedule) });
  })
);

router.patch(
  '/:id',
  validate(scheduleSchema),
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    await loadOwnedSchedule(req.user.id, scheduleId);
    const record = scheduleRecord(req.body, req.user.timezone);
    await verifyNoConflicts(
      req.user.id,
      req.user.timezone,
      record,
      { excludeScheduleId: scheduleId, allowConflicts: req.body.allow_conflicts }
    );
    await pool.execute(
      `UPDATE schedules SET title = ?, category = ?, start_time = ?, end_time = ?, date = ?,
         days_of_week = ?, recurrence_unit = ?, recurrence_interval = ?, active_from = ?,
         active_until = ?, remind_before_min = ?, notes = ?
       WHERE id = ? AND user_id = ?`,
      [
        record.title, record.category, record.start_time, record.end_time, record.date,
        record.days_of_week, record.recurrence_unit, record.recurrence_interval,
        record.active_from, record.active_until, record.remind_before_min, record.notes,
        scheduleId, req.user.id,
      ]
    );
    await pool.execute(
      `UPDATE reminder_jobs SET status = 'cancelled'
       WHERE user_id = ? AND source_type = 'schedule' AND source_id = ? AND status IN ('pending','processing')`,
      [req.user.id, scheduleId]
    );
    const schedule = await loadOwnedSchedule(req.user.id, scheduleId);
    res.json({ schedule: publicSchedule(schedule) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const scheduleId = idSchema.parse(req.params.id);
    await loadOwnedSchedule(req.user.id, scheduleId);
    await pool.execute(
      'DELETE FROM reminder_jobs WHERE user_id = ? AND source_type = ? AND source_id = ?',
      [req.user.id, 'schedule', scheduleId]
    );
    await pool.execute(
      'DELETE FROM notifications WHERE user_id = ? AND ref_key LIKE ?',
      [req.user.id, `schedule:${scheduleId}:%`]
    );
    const [result] = await pool.execute('DELETE FROM schedules WHERE id = ? AND user_id = ?', [scheduleId, req.user.id]);
    if (!result.affectedRows) throw notFound('Routine not found');
    res.status(204).end();
  })
);

export default router;
