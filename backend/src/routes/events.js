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
  expandEventOccurrences,
  findOverlaps,
  isEventOccurrence,
  localDateInZone,
  localDateRangeUtc,
  sqlUtcToEpoch,
  weekdayMask,
  zonedDateTimeToSqlUtc,
} from '../services/scheduler.js';

const router = Router();
router.use(requireAuth);

const CATEGORIES = ['birthday', 'meeting', 'university', 'personal', 'deadline', 'appointment', 'other'];
const RECURRENCES = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const titleSchema = z.string().trim().min(1).max(200);
const nullableText = (max) => z.string().trim().max(max).nullable();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const eventSchema = z.object({
  title: titleSchema,
  description: nullableText(10000),
  category: z.enum(CATEGORIES),
  location: nullableText(255),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(),
  start_date: dateSchema,
  start_time: timeSchema,
  end_date: dateSchema,
  end_time: timeSchema,
  all_day: z.boolean().default(false),
  recurrence: z.enum(RECURRENCES).default('none'),
  recurrence_interval: z.number().int().min(1).max(366).default(1),
  recurrence_days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  recurrence_until: dateSchema.nullable().default(null),
  remind_before_min: z.number().int().min(0).max(10080).nullable().default(null),
  scope: z.enum(['series', 'occurrence']).default('series'),
  occurrence_date: dateSchema.optional(),
  allow_conflicts: z.boolean().default(false),
}).strict().superRefine((data, ctx) => {
  if (new Date(`${data.end_date}T00:00:00Z`) < new Date(`${data.start_date}T00:00:00Z`)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['end_date'], message: 'End date must be on or after start date' });
  }
  if (data.start_date === data.end_date && !data.all_day && data.end_time <= data.start_time) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['end_time'], message: 'End time must be after start time' });
  }
  const durationDays = (Date.parse(`${data.end_date}T00:00:00Z`) - Date.parse(`${data.start_date}T00:00:00Z`)) / 86400000;
  if (durationDays > 31) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['end_date'], message: 'Events cannot exceed 32 calendar days' });
  }
  if (data.recurrence_until && data.recurrence_until < data.start_date) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recurrence_until'], message: 'Repeat until must not be before the event starts' });
  }
  if (data.scope === 'occurrence' && !data.occurrence_date) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['occurrence_date'], message: 'Choose the occurrence to edit' });
  }
  if (data.recurrence === 'weekly' && data.recurrence_days.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recurrence_days'], message: 'Select at least one weekday' });
  }
  if (new Set(data.recurrence_days).size !== data.recurrence_days.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recurrence_days'], message: 'Repeat weekdays must not contain duplicates' });
  }
});

const eventIdSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid event ID');
const deleteQuerySchema = z.object({
  scope: z.enum(['series', 'occurrence']).default('series'),
  occurrence_date: dateSchema.optional(),
}).strict().superRefine((data, ctx) => {
  if (data.scope === 'occurrence' && !data.occurrence_date) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['occurrence_date'], message: 'Choose the occurrence to delete' });
  }
});

function eventRecord(data, timeZone) {
  const startTime = data.all_day ? '00:00' : data.start_time;
  const endTime = data.all_day ? '00:00' : data.end_time;
  const endDate = data.all_day ? addLocalDays(data.end_date, 1) : data.end_date;
  let startsAt;
  let endsAt;
  try {
    startsAt = zonedDateTimeToSqlUtc(data.start_date, startTime, timeZone);
    endsAt = zonedDateTimeToSqlUtc(endDate, endTime, timeZone);
  } catch (err) {
    if (err instanceof RangeError) throw badRequest(err.message);
    throw err;
  }
  if (sqlUtcToEpoch(endsAt) <= sqlUtcToEpoch(startsAt)) throw badRequest('Event end must be after its start');
  const mask = data.recurrence === 'weekly'
    ? (data.recurrence_days.length ? data.recurrence_days : [new Date(`${data.start_date}T00:00:00Z`).getUTCDay()])
        .reduce((bits, day) => bits | (1 << day), 0)
    : null;
  return {
    title: data.title,
    description: data.description,
    category: data.category,
    location: data.location,
    color: data.color,
    starts_at: startsAt,
    ends_at: endsAt,
    all_day: data.all_day ? 1 : 0,
    recurrence: data.recurrence,
    recurrence_interval: data.recurrence === 'none' ? 1 : data.recurrence_interval,
    recurrence_days_of_week: mask,
    recurrence_until: data.recurrence === 'none' ? null : data.recurrence_until,
    remind_before_min: data.remind_before_min,
  };
}

function publicEvent(row, timeZone) {
  const start = epochToZonedParts(sqlUtcToEpoch(row.starts_at), timeZone);
  const end = row.ends_at ? epochToZonedParts(sqlUtcToEpoch(row.ends_at), timeZone) : start;
  const endDate = row.all_day ? addLocalDays(end.date, -1) : end.date;
  const days = Number(row.recurrence_days_of_week || 0);
  const recurrenceDays = Array.from({ length: 7 }, (_, day) => day).filter((day) => days & (1 << day));
  if (row.recurrence === 'weekly' && recurrenceDays.length === 0) {
    recurrenceDays.push(new Date(`${start.date}T00:00:00Z`).getUTCDay());
  }
  return {
    id: String(row.id),
    title: row.title,
    description: row.description,
    category: row.category,
    location: row.location,
    color: row.color,
    start_date: start.date,
    start_time: start.time.slice(0, 5),
    end_date: endDate,
    end_time: end.time.slice(0, 5),
    all_day: Boolean(row.all_day),
    recurrence: row.recurrence,
    recurrence_interval: Number(row.recurrence_interval || 1),
    recurrence_days: recurrenceDays,
    recurrence_until: row.recurrence_until,
    remind_before_min: row.remind_before_min === null ? null : Number(row.remind_before_min),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function loadOwnedEvent(userId, eventId) {
  const [event] = await query('SELECT * FROM events WHERE id = ? AND user_id = ? LIMIT 1', [eventId, userId]);
  if (!event) throw notFound('Event not found');
  return event;
}

function conflictWindow(record, timeZone) {
  const anchor = epochToZonedParts(sqlUtcToEpoch(record.starts_at), timeZone).date;
  const today = epochToZonedParts(Date.now(), timeZone).date;
  const from = anchor < today ? today : anchor;
  const horizon = addLocalDays(from, record.recurrence === 'none' ? 0 : 365);
  const to = record.recurrence_until && record.recurrence_until < horizon ? record.recurrence_until : horizon;
  return { from, to };
}

async function verifyNoConflicts(userId, timeZone, record, { excludeEventId, occurrenceDate, allowConflicts }) {
  if (allowConflicts) return;
  const localStart = epochToZonedParts(sqlUtcToEpoch(record.starts_at), timeZone).date;
  const window = occurrenceDate
    ? { from: localStart, to: localStart }
    : conflictWindow(record, timeZone);
  if (window.to < window.from) return;
  const existing = (await getCalendarItems(userId, timeZone, window.from, window.to))
    .filter((item) => !item.read_only && item.source_id !== String(excludeEventId || ''));
  let candidates;
  if (occurrenceDate) {
    candidates = expandEventOccurrences(
      { ...record, id: excludeEventId || 'draft', recurrence: 'none', recurrence_until: null },
      localStart,
      localStart,
      timeZone
    ).map((item) => ({ ...item, occurrence_date: occurrenceDate }));
  } else {
    candidates = expandEventOccurrences(
      { ...record, id: excludeEventId || 'draft' },
      window.from,
      window.to,
      timeZone
    );
  }
  const conflicts = findOverlaps(candidates, existing);
  if (conflicts.length) throw conflict('This event overlaps another scheduled item', { conflicts });
}

async function insertEvent(userId, record) {
  const [result] = await pool.execute(
    `INSERT INTO events
      (user_id, title, description, category, location, color, starts_at, ends_at, all_day,
       recurrence, recurrence_interval, recurrence_days_of_week, recurrence_until, remind_before_min)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId, record.title, record.description, record.category, record.location, record.color,
      record.starts_at, record.ends_at, record.all_day, record.recurrence, record.recurrence_interval,
      record.recurrence_days_of_week, record.recurrence_until, record.remind_before_min,
    ]
  );
  return result.insertId;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const events = await query('SELECT * FROM events WHERE user_id = ? ORDER BY starts_at DESC, id DESC', [req.user.id]);
    res.json({ events: events.map((event) => publicEvent(event, req.user.timezone)) });
  })
);

router.post(
  '/',
  validate(eventSchema),
  asyncHandler(async (req, res) => {
    const record = eventRecord(req.body, req.user.timezone);
    await verifyNoConflicts(req.user.id, req.user.timezone, record, { allowConflicts: req.body.allow_conflicts });
    const eventId = await insertEvent(req.user.id, record);
    const event = await loadOwnedEvent(req.user.id, eventId);
    res.status(201).json({ event: publicEvent(event, req.user.timezone) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.parse(req.params.id);
    const event = await loadOwnedEvent(req.user.id, eventId);
    res.json({ event: publicEvent(event, req.user.timezone) });
  })
);

router.patch(
  '/:id',
  validate(eventSchema),
  asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.parse(req.params.id);
    const current = await loadOwnedEvent(req.user.id, eventId);
    const record = eventRecord(req.body, req.user.timezone);

    if (req.body.scope === 'occurrence' && current.recurrence !== 'none') {
      const occurrenceDate = req.body.occurrence_date;
      if (!isEventOccurrence(current, epochToZonedParts(sqlUtcToEpoch(current.starts_at), req.user.timezone).date, occurrenceDate)) {
        throw notFound('Event occurrence not found');
      }
      const start = req.body.all_day ? '00:00' : req.body.start_time;
      const endDate = req.body.all_day ? addLocalDays(req.body.end_date, 1) : req.body.end_date;
      const end = req.body.all_day ? '00:00' : req.body.end_time;
      const overrideData = {
        title: record.title,
        description: record.description,
        category: record.category,
        location: record.location,
        color: record.color,
        starts_at: zonedDateTimeToSqlUtc(req.body.start_date, start, req.user.timezone),
        ends_at: zonedDateTimeToSqlUtc(endDate, end, req.user.timezone),
        all_day: record.all_day,
        remind_before_min: record.remind_before_min,
      };
      await verifyNoConflicts(
        req.user.id,
        req.user.timezone,
        { ...record, starts_at: overrideData.starts_at, ends_at: overrideData.ends_at, all_day: overrideData.all_day },
        { excludeEventId: eventId, occurrenceDate, allowConflicts: req.body.allow_conflicts }
      );
      await pool.execute(
        `INSERT INTO event_occurrence_overrides (user_id, event_id, occurrence_date, status, override_data)
         VALUES (?, ?, ?, 'overridden', ?)
         ON DUPLICATE KEY UPDATE status = 'overridden', override_data = VALUES(override_data)`,
        [req.user.id, eventId, occurrenceDate, JSON.stringify(overrideData)]
      );
      await pool.execute(
        `UPDATE reminder_jobs SET status = 'cancelled'
         WHERE user_id = ? AND source_type = 'event' AND source_id = ? AND occurrence_key = ? AND status IN ('pending','processing')`,
        [req.user.id, eventId, occurrenceDate]
      );
      res.json({ occurrence: { ...overrideData, occurrence_date: occurrenceDate } });
      return;
    }

    await verifyNoConflicts(
      req.user.id,
      req.user.timezone,
      record,
      { excludeEventId: eventId, allowConflicts: req.body.allow_conflicts }
    );
    await pool.execute(
      `UPDATE events SET title = ?, description = ?, category = ?, location = ?, color = ?,
         starts_at = ?, ends_at = ?, all_day = ?, recurrence = ?, recurrence_interval = ?,
         recurrence_days_of_week = ?, recurrence_until = ?, remind_before_min = ?
       WHERE id = ? AND user_id = ?`,
      [
        record.title, record.description, record.category, record.location, record.color,
        record.starts_at, record.ends_at, record.all_day, record.recurrence, record.recurrence_interval,
        record.recurrence_days_of_week, record.recurrence_until, record.remind_before_min, eventId, req.user.id,
      ]
    );
    await pool.execute(
      `UPDATE reminder_jobs SET status = 'cancelled'
       WHERE user_id = ? AND source_type = 'event' AND source_id = ? AND status IN ('pending','processing')`,
      [req.user.id, eventId]
    );
    await pool.execute(
      `DELETE FROM event_occurrence_overrides
       WHERE user_id = ? AND event_id = ? AND occurrence_date >= ?`,
      [req.user.id, eventId, localDateInZone(new Date(), req.user.timezone)]
    );
    const updated = await loadOwnedEvent(req.user.id, eventId);
    res.json({ event: publicEvent(updated, req.user.timezone) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.parse(req.params.id);
    const event = await loadOwnedEvent(req.user.id, eventId);
    const { scope, occurrence_date: occurrenceDate } = deleteQuerySchema.parse(req.query);
    if (scope === 'occurrence' && event.recurrence !== 'none') {
      if (!isEventOccurrence(event, epochToZonedParts(sqlUtcToEpoch(event.starts_at), req.user.timezone).date, occurrenceDate)) {
        throw notFound('Event occurrence not found');
      }
      await pool.execute(
        `INSERT INTO event_occurrence_overrides (user_id, event_id, occurrence_date, status)
         VALUES (?, ?, ?, 'cancelled')
         ON DUPLICATE KEY UPDATE status = 'cancelled', override_data = NULL`,
        [req.user.id, eventId, occurrenceDate]
      );
      await pool.execute(
        `UPDATE reminder_jobs SET status = 'cancelled'
         WHERE user_id = ? AND source_type = 'event' AND source_id = ? AND occurrence_key = ? AND status IN ('pending','processing')`,
        [req.user.id, eventId, occurrenceDate]
      );
      res.status(204).end();
      return;
    }
    await pool.execute(
      'DELETE FROM reminder_jobs WHERE user_id = ? AND source_type = ? AND source_id = ?',
      [req.user.id, 'event', eventId]
    );
    await pool.execute(
      'DELETE FROM notifications WHERE user_id = ? AND ref_key LIKE ?',
      [req.user.id, `event:${eventId}:%`]
    );
    const [result] = await pool.execute('DELETE FROM events WHERE id = ? AND user_id = ?', [eventId, req.user.id]);
    if (!result.affectedRows) throw notFound('Event not found');
    res.status(204).end();
  })
);

export default router;
