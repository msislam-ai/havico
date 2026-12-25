import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { getCalendarItems } from './calendarData.js';
import {
  addLocalDays,
  epochToZonedParts,
  findOverlaps,
  localDateInZone,
  localDateRangeUtc,
  sqlUtcToEpoch,
  zonedDateTimeToSqlUtc,
} from './scheduler.js';
import { elapsedSeconds, localDateUtcBounds, remainingSeconds, toIsoUtc } from './focusTimer.js';
import { loadOwnedSubject, loadOwnedTopic, studyPeriods, topicProgressStatus } from './study.js';
import { assertExamStudyPlan, daysUntilExam, examProgress } from './examPlanner.js';
import {
  assertOwnedNoteAssociation,
  assertOwnedNoteFolder,
  normalizeNoteTags,
  publicNote,
  sanitizeNoteContent,
} from './notes.js';
import { amountSchema, BUDGET_WARNING_PERCENT, loadOwnedTransaction } from '../routes/finance.js';
import { loadDailyReviewDay } from '../routes/dailyReviews.js';
import { recordUserActivitySnapshot } from './dashboardHistory.js';
import { processFocusSessionReward } from './rewards.js';

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid numeric ID');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid YYYY-MM-DD date');
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM 24-hour time');
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code');
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable();

const EVENT_CATEGORIES = ['birthday', 'meeting', 'university', 'personal', 'deadline', 'appointment', 'other'];
const EVENT_RECURRENCES = ['none', 'daily', 'weekly', 'monthly', 'yearly'];

function sqlNowUtc() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start, end };
}

async function getPreferredCurrency(userId) {
  const [row] = await query('SELECT currency FROM user_preferences WHERE user_id = ? LIMIT 1', [userId]);
  return row?.currency || 'BDT';
}

async function resolveSubjectByIdOrName(userId, { subject_id, subject_name }) {
  if (subject_id) return loadOwnedSubject(pool, userId, subject_id, false);
  if (!subject_name) throw badRequest('Provide subject_id or subject_name');
  const escaped = subject_name.replace(/[\\%_]/g, '\\$&');
  const rows = await query(
    'SELECT * FROM study_subjects WHERE user_id = ? AND archived = 0 AND name LIKE ? ORDER BY updated_at DESC LIMIT 5',
    [userId, `%${escaped}%`]
  );
  if (rows.length === 0) throw notFound(`No study subject matching "${subject_name}" was found`);
  if (rows.length > 1) {
    const exact = rows.find((r) => r.name.toLowerCase() === subject_name.toLowerCase());
    if (exact) return exact;
    throw conflict(`Multiple study subjects match "${subject_name}": ${rows.map((r) => `${r.name} (ID ${r.id})`).join(', ')}`);
  }
  return rows[0];
}

export const EXTRA_TOOLS = [
  // ===================== CALENDAR & EVENTS =====================
  {
    name: 'get_calendar_agenda',
    description: 'List events, routines, tasks, and exams on the user calendar for a date range (defaults to today through 7 days ahead).',
    parameters: {
      type: 'object',
      properties: {
        from_date: { type: 'string', description: 'Start date YYYY-MM-DD (optional).' },
        to_date: { type: 'string', description: 'End date YYYY-MM-DD (optional).' },
      },
    },
    schema: z.object({
      from_date: dateSchema.optional(),
      to_date: dateSchema.optional(),
    }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const from = args.from_date || today;
      const to = args.to_date || addLocalDays(from, 7);
      if (to < from) throw badRequest('to_date must be on or after from_date');
      const items = await getCalendarItems(user.id, tz, from, to);
      return {
        data: {
          from,
          to,
          count: items.length,
          items: items.slice(0, 60).map((item) => ({
            id: item.id,
            source_id: item.source_id,
            kind: item.kind,
            title: item.title,
            date: item.occurrence_date,
            starts_at: item.starts_at,
            ends_at: item.ends_at,
            all_day: Boolean(item.all_day),
            category: item.category || null,
            status: item.status || null,
          })),
        },
        links: [{ label: 'Open Calendar', to: `/calendar?date=${from}` }],
      };
    },
  },
  {
    name: 'create_event',
    description: 'Create a calendar event. Checks for schedule conflicts automatically.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string', enum: EVENT_CATEGORIES },
        location: { type: 'string' },
        start_date: { type: 'string', description: 'YYYY-MM-DD' },
        start_time: { type: 'string', description: 'HH:MM 24-hour time' },
        end_date: { type: 'string', description: 'YYYY-MM-DD (defaults to start_date)' },
        end_time: { type: 'string', description: 'HH:MM 24-hour time' },
        all_day: { type: 'boolean' },
        recurrence: { type: 'string', enum: EVENT_RECURRENCES },
        allow_conflicts: { type: 'boolean' },
      },
      required: ['title', 'start_date'],
    },
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().max(5000).nullable().optional(),
      category: z.enum(EVENT_CATEGORIES).default('personal'),
      location: z.string().trim().max(255).nullable().optional(),
      color: colorSchema.optional(),
      start_date: dateSchema,
      start_time: timeSchema.default('09:00'),
      end_date: dateSchema.optional(),
      end_time: timeSchema.optional(),
      all_day: z.boolean().default(false),
      recurrence: z.enum(EVENT_RECURRENCES).default('none'),
      allow_conflicts: z.boolean().default(false),
    }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const endDate = args.end_date || args.start_date;
      const startTime = args.all_day ? '00:00' : args.start_time;
      let endTime = args.all_day ? '00:00' : (args.end_time || null);
      if (!args.all_day && !endTime) {
        const [h, m] = startTime.split(':').map(Number);
        endTime = `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
      const actualEndDate = args.all_day ? addLocalDays(endDate, 1) : (endTime <= startTime && endDate === args.start_date ? addLocalDays(endDate, 1) : endDate);
      const startsAt = zonedDateTimeToSqlUtc(args.start_date, startTime, tz);
      const endsAt = zonedDateTimeToSqlUtc(actualEndDate, endTime, tz);
      if (sqlUtcToEpoch(endsAt) <= sqlUtcToEpoch(startsAt)) {
        throw badRequest('Event end must be after its start');
      }

      const rangeFrom = addLocalDays(args.start_date, -1);
      const rangeTo = addLocalDays(actualEndDate, 1);
      const existing = await getCalendarItems(user.id, tz, rangeFrom, rangeTo);
      const conflicts = findOverlaps([{ id: 'candidate', title: args.title, starts_at: startsAt, ends_at: endsAt }], existing.filter((i) => ['event', 'routine', 'exam'].includes(i.kind)));
      if (conflicts.length && !args.allow_conflicts) {
        return {
          data: {
            created: false,
            requires_conflict_acknowledgement: true,
            conflicts: conflicts.map((c) => ({ title: c.title, starts_at: c.starts_at, ends_at: c.ends_at })),
            message: 'This event overlaps with an existing scheduled item. Ask the user if they want a different time or want to schedule it anyway with allow_conflicts=true.',
          },
          links: [{ label: 'Open Calendar', to: `/calendar?date=${args.start_date}` }],
        };
      }

      const [result] = await pool.execute(
        `INSERT INTO events
           (user_id, title, description, category, location, color, starts_at, ends_at, all_day,
            recurrence, recurrence_interval, recurrence_days_of_week, recurrence_until, remind_before_min)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, 30)`,
        [
          user.id, args.title, args.description ?? null, args.category, args.location ?? null,
          args.color ?? null, startsAt, endsAt, args.all_day ? 1 : 0, args.recurrence,
        ]
      );
      return {
        data: {
          created: true,
          event: { id: String(result.insertId), title: args.title, start_date: args.start_date, start_time: startTime, end_time: endTime, all_day: args.all_day, category: args.category },
        },
        mutatedPaths: ['/events', '/calendar', '/dashboard'],
        links: [{ label: 'View on Calendar', to: `/calendar?date=${args.start_date}` }],
      };
    },
  },
  {
    name: 'update_event',
    description: 'Update an existing calendar event owned by the user.',
    parameters: {
      type: 'object',
      properties: {
        event_id: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string', enum: EVENT_CATEGORIES },
        location: { type: 'string' },
        start_date: { type: 'string' },
        start_time: { type: 'string' },
        end_date: { type: 'string' },
        end_time: { type: 'string' },
        all_day: { type: 'boolean' },
      },
      required: ['event_id'],
    },
    schema: z.object({
      event_id: idSchema,
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().max(5000).nullable().optional(),
      category: z.enum(EVENT_CATEGORIES).optional(),
      location: z.string().trim().max(255).nullable().optional(),
      start_date: dateSchema.optional(),
      start_time: timeSchema.optional(),
      end_date: dateSchema.optional(),
      end_time: timeSchema.optional(),
      all_day: z.boolean().optional(),
    }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const [current] = await query('SELECT * FROM events WHERE id = ? AND user_id = ? LIMIT 1', [args.event_id, user.id]);
      if (!current) throw notFound('Event not found');

      const curStart = epochToZonedParts(sqlUtcToEpoch(current.starts_at), tz);
      const curEnd = current.ends_at ? epochToZonedParts(sqlUtcToEpoch(current.ends_at), tz) : curStart;
      const allDay = args.all_day ?? Boolean(current.all_day);
      const startDate = args.start_date ?? curStart.date;
      const endDate = args.end_date ?? (args.start_date && curEnd.date === curStart.date ? args.start_date : curEnd.date);
      const startTime = allDay ? '00:00' : (args.start_time ?? curStart.time.slice(0, 5));
      const endTime = allDay ? '00:00' : (args.end_time ?? curEnd.time.slice(0, 5));
      const startsAt = zonedDateTimeToSqlUtc(startDate, startTime, tz);
      const endsAt = zonedDateTimeToSqlUtc(allDay ? addLocalDays(endDate, 1) : endDate, endTime, tz);
      if (sqlUtcToEpoch(endsAt) <= sqlUtcToEpoch(startsAt)) throw badRequest('Event end must be after its start');

      await pool.execute(
        `UPDATE events
         SET title = ?, description = ?, category = ?, location = ?, starts_at = ?, ends_at = ?, all_day = ?
         WHERE id = ? AND user_id = ?`,
        [
          args.title ?? current.title,
          args.description !== undefined ? args.description : current.description,
          args.category ?? current.category,
          args.location !== undefined ? args.location : current.location,
          startsAt,
          endsAt,
          allDay ? 1 : 0,
          args.event_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, event_id: args.event_id, title: args.title ?? current.title, start_date: startDate, start_time: startTime, end_time: endTime },
        mutatedPaths: ['/events', '/calendar', '/dashboard'],
        links: [{ label: 'Open Calendar', to: `/calendar?date=${startDate}` }],
      };
    },
  },
  {
    name: 'delete_event',
    riskLevel: 'delete',
    description: 'Delete a calendar event permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { event_id: { type: 'string' } },
      required: ['event_id'],
    },
    schema: z.object({ event_id: idSchema }).strict(),
    async preview(args, user) {
      const [row] = await query('SELECT id, title, starts_at FROM events WHERE id = ? AND user_id = ? LIMIT 1', [args.event_id, user.id]);
      if (!row) throw notFound('Event not found');
      const d = epochToZonedParts(sqlUtcToEpoch(row.starts_at), user.timezone || 'UTC').date;
      return {
        summary: `Delete calendar event "${row.title}" (${d})`,
        impact: { type: 'event', id: String(row.id), title: row.title, date: d, permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM events WHERE id = ? AND user_id = ?', [args.event_id, user.id]);
      if (!result.affectedRows) throw notFound('Event not found');
      return {
        data: { deleted: true, event_id: args.event_id },
        mutatedPaths: ['/events', '/calendar', '/dashboard'],
        links: [{ label: 'Open Calendar', to: '/calendar' }],
      };
    },
  },

  // ===================== FOCUS SESSIONS =====================
  {
    name: 'get_focus_status',
    description: 'Check the currently active focus timer (if any) and today\'s completed focus summary.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const tz = user.timezone || 'UTC';
      const todayBounds = localDateUtcBounds(localDateInZone(new Date(), tz), tz);
      const [activeRows, todayRows] = await Promise.all([
        query(
          `SELECT st.*, sub.name AS subject_name
           FROM focus_timer_state st
           LEFT JOIN study_subjects sub ON sub.id = st.subject_id AND sub.user_id = st.user_id
           WHERE st.user_id = ? LIMIT 1`,
          [user.id]
        ),
        query(
          `SELECT COUNT(*) AS sessions, COALESCE(SUM(actual_seconds), 0) AS total_seconds
           FROM focus_sessions
           WHERE user_id = ? AND mode = 'focus' AND status = 'completed'
             AND started_at >= ? AND started_at < ?`,
          [user.id, todayBounds.start, todayBounds.end]
        ),
      ]);
      const active = activeRows[0] || null;
      return {
        data: {
          active_session: active
            ? {
                id: String(active.id),
                mode: active.mode,
                status: active.status,
                title: active.title || null,
                subject_name: active.subject_name || null,
                elapsed_seconds: elapsedSeconds(active),
                remaining_seconds: remainingSeconds(active),
                started_at: toIsoUtc(active.started_at),
              }
            : null,
          today_completed_sessions: Number(todayRows[0]?.sessions || 0),
          today_focus_minutes: Math.round(Number(todayRows[0]?.total_seconds || 0) / 60),
        },
        links: [{ label: 'Open Focus Timer', to: '/focus' }],
      };
    },
  },
  {
    name: 'start_focus_session',
    description: 'Start a new focus timer session (optionally with a title or study subject).',
    parameters: {
      type: 'object',
      properties: {
        duration_min: { type: 'integer', description: 'Duration in minutes (1–180).' },
        mode: { type: 'string', enum: ['focus', 'short_break', 'long_break'] },
        title: { type: 'string' },
        subject_id: { type: 'string' },
      },
    },
    schema: z.object({
      duration_min: z.number().int().min(1).max(180).default(25),
      mode: z.enum(['focus', 'short_break', 'long_break']).default('focus'),
      title: z.string().trim().max(160).nullable().optional(),
      subject_id: idSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      const [existing] = await query('SELECT id FROM focus_timer_state WHERE user_id = ? LIMIT 1', [user.id]);
      if (existing) {
        throw conflict('A focus session is already active. Pause, complete, or cancel it first.');
      }
      if (args.subject_id) {
        await loadOwnedSubject(pool, user.id, args.subject_id, true);
      }
      const plannedSeconds = args.duration_min * 60;
      const startedAt = sqlNowUtc();
      const [result] = await pool.execute(
        `INSERT INTO focus_timer_state
           (user_id, mode, title, planned_seconds, status, started_at, paused_at, paused_seconds, subject_id)
         VALUES (?, ?, ?, ?, 'running', ?, NULL, 0, ?)`,
        [user.id, args.mode, args.title ?? null, plannedSeconds, startedAt, args.subject_id ?? null]
      );
      return {
        data: { started: true, timer_id: String(result.insertId), mode: args.mode, duration_min: args.duration_min, title: args.title ?? null },
        mutatedPaths: ['/focus-sessions', '/dashboard'],
        links: [{ label: 'Open Focus Timer', to: '/focus' }],
      };
    },
  },
  {
    name: 'pause_focus_session',
    description: 'Pause the currently running focus timer.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const [active] = await query('SELECT * FROM focus_timer_state WHERE user_id = ? LIMIT 1', [user.id]);
      if (!active) throw notFound('No active focus session found');
      if (active.status === 'paused') return { data: { timer_id: String(active.id), status: 'paused', already_paused: true } };
      await pool.execute(
        "UPDATE focus_timer_state SET status = 'paused', paused_at = ? WHERE id = ? AND user_id = ?",
        [sqlNowUtc(), active.id, user.id]
      );
      return {
        data: { paused: true, timer_id: String(active.id) },
        mutatedPaths: ['/focus-sessions', '/dashboard'],
        links: [{ label: 'Open Focus Timer', to: '/focus' }],
      };
    },
  },
  {
    name: 'resume_focus_session',
    description: 'Resume the currently paused focus timer.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const [active] = await query('SELECT * FROM focus_timer_state WHERE user_id = ? LIMIT 1', [user.id]);
      if (!active) throw notFound('No active focus session found');
      if (active.status === 'running') return { data: { timer_id: String(active.id), status: 'running', already_running: true } };
      const pausedEpoch = active.paused_at ? sqlUtcToEpoch(active.paused_at) : Date.now();
      const extraPaused = Math.max(0, Math.floor((Date.now() - pausedEpoch) / 1000));
      await pool.execute(
        "UPDATE focus_timer_state SET status = 'running', paused_at = NULL, paused_seconds = paused_seconds + ? WHERE id = ? AND user_id = ?",
        [extraPaused, active.id, user.id]
      );
      return {
        data: { resumed: true, timer_id: String(active.id) },
        mutatedPaths: ['/focus-sessions', '/dashboard'],
        links: [{ label: 'Open Focus Timer', to: '/focus' }],
      };
    },
  },
  {
    name: 'complete_focus_session',
    description: 'Finish and record the currently active focus session.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const [active] = await query('SELECT * FROM focus_timer_state WHERE user_id = ? LIMIT 1', [user.id]);
      if (!active) throw notFound('No active focus session found');
      const actualSeconds = Math.max(1, Math.min(Number(active.planned_seconds), elapsedSeconds(active) || Number(active.planned_seconds)));
      const endedAt = sqlNowUtc();
      const [result] = await pool.execute(
        `INSERT INTO focus_sessions
           (user_id, mode, title, planned_seconds, actual_seconds, status, started_at, ended_at, subject_id, topic_id, study_notes)
         VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?)`,
        [
          user.id, active.mode, active.title ?? null, active.planned_seconds, actualSeconds,
          active.started_at, endedAt, active.subject_id ?? null, active.topic_id ?? null, active.study_notes ?? null,
        ]
      );
      await pool.execute('DELETE FROM focus_timer_state WHERE user_id = ?', [user.id]);
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      await processFocusSessionReward(user.id, user.timezone, { id: String(result.insertId), mode: active.mode, actual_seconds: actualSeconds }).catch(() => {});
      return {
        data: { completed: true, session_id: String(result.insertId), mode: active.mode, actual_minutes: Math.round(actualSeconds / 60) },
        mutatedPaths: ['/focus-sessions', '/productivity', '/dashboard'],
        links: [{ label: 'View Focus History', to: '/focus' }],
      };
    },
  },
  {
    name: 'cancel_focus_session',
    description: 'Cancel the currently active focus session without recording it as completed.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const [active] = await query('SELECT * FROM focus_timer_state WHERE user_id = ? LIMIT 1', [user.id]);
      if (!active) throw notFound('No active focus session found');
      await pool.execute('DELETE FROM focus_timer_state WHERE user_id = ?', [user.id]);
      return {
        data: { cancelled: true, timer_id: String(active.id) },
        mutatedPaths: ['/focus-sessions', '/dashboard'],
        links: [{ label: 'Open Focus Timer', to: '/focus' }],
      };
    },
  },
  {
    name: 'get_focus_history',
    description: 'List recent completed focus sessions for the user.',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'integer' } },
    },
    schema: z.object({ limit: z.number().int().min(1).max(30).default(10) }).strict(),
    async run(args, user) {
      const rows = await query(
        `SELECT s.id, s.mode, s.planned_seconds, s.actual_seconds, s.status, s.started_at,
                t.title AS task_title, sub.name AS subject_name
         FROM focus_sessions s
         LEFT JOIN tasks t ON t.id = s.task_id AND t.user_id = s.user_id
         LEFT JOIN study_subjects sub ON sub.id = s.subject_id AND sub.user_id = s.user_id
         WHERE s.user_id = ? AND s.status = 'completed'
         ORDER BY s.started_at DESC
         LIMIT ${toSqlLimit(args.limit, 10)}`,
        [user.id]
      );
      return {
        data: {
          sessions: rows.map((r) => ({
            id: String(r.id),
            mode: r.mode,
            actual_minutes: Math.round(Number(r.actual_seconds || 0) / 60),
            task_title: r.task_title || null,
            subject_name: r.subject_name || null,
            started_at: toIsoUtc(r.started_at),
          })),
        },
        links: [{ label: 'Open Focus Timer', to: '/focus' }],
      };
    },
  },

  // ===================== STUDY & EXAMS =====================
  {
    name: 'list_study_subjects',
    description: 'List study subjects with their topics and completion progress.',
    parameters: {
      type: 'object',
      properties: { include_archived: { type: 'boolean' } },
    },
    schema: z.object({ include_archived: z.boolean().default(false) }).strict(),
    async run(args, user) {
      const subjects = await query(
        `SELECT id, name, color, description, archived
         FROM study_subjects
         WHERE user_id = ? ${args.include_archived ? '' : 'AND archived = 0'}
         ORDER BY archived ASC, name ASC`,
        [user.id]
      );
      const topics = await query(
        'SELECT id, subject_id, title, progress_percent, status FROM study_topics WHERE user_id = ? ORDER BY title ASC',
        [user.id]
      );
      const bySubject = new Map();
      for (const t of topics) {
        const key = String(t.subject_id);
        if (!bySubject.has(key)) bySubject.set(key, []);
        bySubject.get(key).push({ id: String(t.id), title: t.title, progress_percent: Number(t.progress_percent), status: t.status });
      }
      return {
        data: {
          subjects: subjects.map((s) => {
            const list = bySubject.get(String(s.id)) || [];
            const avg = list.length ? Math.round(list.reduce((sum, t) => sum + t.progress_percent, 0) / list.length) : 0;
            return {
              id: String(s.id),
              name: s.name,
              description: s.description || null,
              progress_percent: avg,
              topic_count: list.length,
              topics: list.slice(0, 15),
            };
          }),
        },
        links: [{ label: 'Open Study', to: '/study' }],
      };
    },
  },
  {
    name: 'create_study_subject',
    description: 'Create a new study subject.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
      },
      required: ['name'],
    },
    schema: z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().trim().max(500).nullable().optional(),
      color: colorSchema.optional(),
    }).strict(),
    async run(args, user) {
      const [result] = await pool.execute(
        'INSERT INTO study_subjects (user_id, name, color, description, archived) VALUES (?, ?, ?, ?, 0)',
        [user.id, args.name, args.color ?? '#155e63', args.description ?? null]
      );
      return {
        data: { created: true, subject: { id: String(result.insertId), name: args.name } },
        mutatedPaths: ['/study', '/dashboard'],
        links: [{ label: 'Open Study', to: `/study?subject=${result.insertId}` }],
      };
    },
  },
  {
    name: 'create_study_topic',
    description: 'Add a topic under a study subject.',
    parameters: {
      type: 'object',
      properties: {
        subject_id: { type: 'string' },
        subject_name: { type: 'string' },
        name: { type: 'string' },
      },
      required: ['name'],
    },
    schema: z.object({
      subject_id: idSchema.optional(),
      subject_name: z.string().trim().min(1).max(120).optional(),
      name: z.string().trim().min(1).max(160),
    }).strict(),
    async run(args, user) {
      const subject = await resolveSubjectByIdOrName(user.id, args);
      const [result] = await pool.execute(
        "INSERT INTO study_topics (user_id, subject_id, title, progress_percent, status) VALUES (?, ?, ?, 0, 'not_started')",
        [user.id, subject.id, args.name]
      );
      return {
        data: { created: true, topic: { id: String(result.insertId), subject_id: String(subject.id), subject_name: subject.name, title: args.name, progress_percent: 0 } },
        mutatedPaths: ['/study', '/dashboard'],
        links: [{ label: 'Open Study', to: `/study?subject=${subject.id}` }],
      };
    },
  },
  {
    name: 'update_study_topic',
    description: 'Update a study topic\'s progress percentage (0–100) or title.',
    parameters: {
      type: 'object',
      properties: {
        topic_id: { type: 'string' },
        progress_percent: { type: 'integer' },
        name: { type: 'string' },
      },
      required: ['topic_id'],
    },
    schema: z.object({
      topic_id: idSchema,
      progress_percent: z.number().int().min(0).max(100).optional(),
      name: z.string().trim().min(1).max(160).optional(),
    }).strict(),
    async run(args, user) {
      const topic = await loadOwnedTopic(pool, user.id, args.topic_id);
      const progress = args.progress_percent ?? Number(topic.progress_percent);
      const status = topicProgressStatus(progress);
      await pool.execute(
        'UPDATE study_topics SET title = ?, progress_percent = ?, status = ? WHERE id = ? AND user_id = ?',
        [args.name ?? topic.title, progress, status, args.topic_id, user.id]
      );
      return {
        data: { updated: true, topic_id: args.topic_id, title: args.name ?? topic.title, progress_percent: progress, status },
        mutatedPaths: ['/study', '/dashboard'],
        links: [{ label: 'Open Study', to: `/study?subject=${topic.subject_id}` }],
      };
    },
  },
  {
    name: 'create_study_plan',
    description: 'Schedule a planned study block for a subject (optionally linked to a topic or exam).',
    parameters: {
      type: 'object',
      properties: {
        subject_id: { type: 'string' },
        subject_name: { type: 'string' },
        topic_id: { type: 'string' },
        exam_id: { type: 'string' },
        planned_date: { type: 'string', description: 'YYYY-MM-DD' },
        planned_min: { type: 'integer', description: 'Minutes (5–600)' },
        notes: { type: 'string' },
      },
      required: ['planned_date', 'planned_min'],
    },
    schema: z.object({
      subject_id: idSchema.optional(),
      subject_name: z.string().trim().min(1).max(120).optional(),
      topic_id: idSchema.nullable().optional(),
      exam_id: idSchema.nullable().optional(),
      planned_date: dateSchema,
      planned_min: z.number().int().min(5).max(600),
      notes: z.string().trim().max(500).nullable().optional(),
    }).strict(),
    async run(args, user) {
      const subject = await resolveSubjectByIdOrName(user.id, args);
      if (args.topic_id) await loadOwnedTopic(pool, user.id, args.topic_id, subject.id);
      if (args.exam_id) await assertExamStudyPlan(pool, user.id, subject.id, args.exam_id, args.planned_date);
      const [result] = await pool.execute(
        `INSERT INTO study_sessions (user_id, subject_id, topic_id, exam_id, planned_date, planned_min, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'planned', ?)`,
        [user.id, subject.id, args.topic_id ?? null, args.exam_id ?? null, args.planned_date, args.planned_min, args.notes ?? null]
      );
      return {
        data: { created: true, study_plan_id: String(result.insertId), subject: subject.name, planned_date: args.planned_date, planned_min: args.planned_min },
        mutatedPaths: ['/study', '/exams', '/dashboard'],
        links: [{ label: 'Open Study', to: `/study?subject=${subject.id}` }],
      };
    },
  },
  {
    name: 'get_study_analytics',
    description: 'Get study time logged today, this week, and this month from completed focus sessions.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const [pref] = await query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]);
      const periods = studyPeriods(user.timezone || 'UTC', Number(pref?.week_starts_on ?? 6));
      const [todayRows, weekRows, monthRows] = await Promise.all([
        query("SELECT COALESCE(SUM(actual_seconds), 0) AS s FROM focus_sessions WHERE user_id = ? AND subject_id IS NOT NULL AND mode = 'focus' AND status = 'completed' AND started_at >= ? AND started_at < ?", [user.id, periods.today.start, periods.today.end]),
        query("SELECT COALESCE(SUM(actual_seconds), 0) AS s FROM focus_sessions WHERE user_id = ? AND subject_id IS NOT NULL AND mode = 'focus' AND status = 'completed' AND started_at >= ? AND started_at < ?", [user.id, periods.week.start, periods.week.end]),
        query("SELECT COALESCE(SUM(actual_seconds), 0) AS s FROM focus_sessions WHERE user_id = ? AND subject_id IS NOT NULL AND mode = 'focus' AND status = 'completed' AND started_at >= ? AND started_at < ?", [user.id, periods.month.start, periods.month.end]),
      ]);
      return {
        data: {
          today_minutes: Math.round(Number(todayRows[0]?.s || 0) / 60),
          week_minutes: Math.round(Number(weekRows[0]?.s || 0) / 60),
          month_minutes: Math.round(Number(monthRows[0]?.s || 0) / 60),
        },
        links: [{ label: 'Open Study Analytics', to: '/study' }],
      };
    },
  },
  {
    name: 'list_exams',
    description: 'List upcoming or all exams with days remaining and preparation progress.',
    parameters: {
      type: 'object',
      properties: { upcoming_only: { type: 'boolean' } },
    },
    schema: z.object({ upcoming_only: z.boolean().default(true) }).strict(),
    async run(args, user) {
      const today = localDateInZone(new Date(), user.timezone || 'UTC');
      const exams = await query(
        `SELECT e.id, e.title, e.exam_date, e.exam_time, e.location, e.priority, e.preparation, s.name AS subject_name
         FROM exams e
         LEFT JOIN study_subjects s ON s.id = e.subject_id AND s.user_id = e.user_id
         WHERE e.user_id = ? ${args.upcoming_only ? 'AND e.exam_date >= ?' : ''}
         ORDER BY e.exam_date ASC LIMIT 30`,
        args.upcoming_only ? [user.id, today] : [user.id]
      );
      if (!exams.length) return { data: { exams: [] }, links: [{ label: 'Open Exams', to: '/exams' }] };
      const ids = exams.map((e) => e.id);
      const placeholders = ids.map(() => '?').join(',');
      const [syllabusRows, revisionRows] = await Promise.all([
        query(`SELECT exam_id, status FROM exam_syllabus_topics WHERE user_id = ? AND exam_id IN (${placeholders})`, [user.id, ...ids]),
        query(`SELECT exam_id, checked_at FROM exam_revision_items WHERE user_id = ? AND exam_id IN (${placeholders})`, [user.id, ...ids]),
      ]);
      return {
        data: {
          exams: exams.map((e) => {
            const d = String(e.exam_date).slice(0, 10);
            const prog = examProgress(
              syllabusRows.filter((r) => Number(r.exam_id) === Number(e.id)),
              revisionRows.filter((r) => Number(r.exam_id) === Number(e.id)),
              e.preparation
            );
            return {
              id: String(e.id),
              title: e.title,
              subject_name: e.subject_name || null,
              exam_date: d,
              exam_time: e.exam_time ? String(e.exam_time).slice(0, 5) : null,
              days_remaining: daysUntilExam(d, today),
              priority: e.priority,
              preparation: e.preparation,
              progress_percent: prog.progress_percent,
              link: `/exams/${e.id}`,
            };
          }),
        },
        links: [{ label: 'Open Exams', to: '/exams' }],
      };
    },
  },
  {
    name: 'create_exam',
    description: 'Create an exam entry with date, optional time, subject, and priority.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        exam_date: { type: 'string', description: 'YYYY-MM-DD' },
        exam_time: { type: 'string', description: 'HH:MM optional' },
        subject_id: { type: 'string' },
        location: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        notes: { type: 'string' },
      },
      required: ['title', 'exam_date'],
    },
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      exam_date: dateSchema,
      exam_time: timeSchema.nullable().optional(),
      subject_id: idSchema.nullable().optional(),
      location: z.string().trim().max(255).nullable().optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).default('high'),
      notes: z.string().trim().max(5000).nullable().optional(),
      remind_days_before: z.number().int().min(0).max(90).default(1),
    }).strict(),
    async run(args, user) {
      if (args.subject_id) await loadOwnedSubject(pool, user.id, args.subject_id, false);
      const [result] = await pool.execute(
        `INSERT INTO exams
           (user_id, subject_id, title, exam_date, exam_time, location, priority, preparation, notes, remind_days_before)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'not_started', ?, ?)`,
        [
          user.id, args.subject_id ?? null, args.title, args.exam_date, args.exam_time ?? null,
          args.location ?? null, args.priority, args.notes ?? null, args.remind_days_before,
        ]
      );
      return {
        data: { created: true, exam: { id: String(result.insertId), title: args.title, exam_date: args.exam_date, priority: args.priority } },
        mutatedPaths: ['/exams', '/calendar', '/dashboard'],
        links: [{ label: `Open ${args.title}`, to: `/exams/${result.insertId}` }],
      };
    },
  },
  {
    name: 'update_exam',
    description: 'Update an exam\'s date, time, priority, preparation status, or notes.',
    parameters: {
      type: 'object',
      properties: {
        exam_id: { type: 'string' },
        title: { type: 'string' },
        exam_date: { type: 'string' },
        exam_time: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        preparation: { type: 'string', enum: ['not_started', 'in_progress', 'ready'] },
        notes: { type: 'string' },
      },
      required: ['exam_id'],
    },
    schema: z.object({
      exam_id: idSchema,
      title: z.string().trim().min(1).max(200).optional(),
      exam_date: dateSchema.optional(),
      exam_time: timeSchema.nullable().optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      preparation: z.enum(['not_started', 'in_progress', 'ready']).optional(),
      notes: z.string().trim().max(5000).nullable().optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT * FROM exams WHERE id = ? AND user_id = ? LIMIT 1', [args.exam_id, user.id]);
      if (!current) throw notFound('Exam not found');
      const nextDate = args.exam_date ?? String(current.exam_date).slice(0, 10);
      const nextTime = args.exam_time !== undefined ? args.exam_time : (current.exam_time ? String(current.exam_time).slice(0, 5) : null);
      await pool.execute(
        `UPDATE exams SET title = ?, exam_date = ?, exam_time = ?, priority = ?, preparation = ?, notes = ?
         WHERE id = ? AND user_id = ?`,
        [
          args.title ?? current.title,
          nextDate,
          nextTime,
          args.priority ?? current.priority,
          args.preparation ?? current.preparation,
          args.notes !== undefined ? args.notes : current.notes,
          args.exam_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, exam_id: args.exam_id, preparation: args.preparation ?? current.preparation, exam_date: nextDate },
        mutatedPaths: ['/exams', '/calendar', '/dashboard'],
        links: [{ label: 'Open Exam', to: `/exams/${args.exam_id}` }],
      };
    },
  },
  {
    name: 'delete_exam',
    riskLevel: 'delete',
    description: 'Delete an exam permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { exam_id: { type: 'string' } },
      required: ['exam_id'],
    },
    schema: z.object({ exam_id: idSchema }).strict(),
    async preview(args, user) {
      const [row] = await query('SELECT id, title, exam_date FROM exams WHERE id = ? AND user_id = ? LIMIT 1', [args.exam_id, user.id]);
      if (!row) throw notFound('Exam not found');
      return {
        summary: `Delete exam "${row.title}" (${String(row.exam_date).slice(0, 10)})`,
        impact: { type: 'exam', id: String(row.id), title: row.title, permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM exams WHERE id = ? AND user_id = ?', [args.exam_id, user.id]);
      if (!result.affectedRows) throw notFound('Exam not found');
      return {
        data: { deleted: true, exam_id: args.exam_id },
        mutatedPaths: ['/exams', '/calendar', '/dashboard'],
        links: [{ label: 'Open Exams', to: '/exams' }],
      };
    },
  },
  {
    name: 'create_exam_revision_item',
    description: 'Add a revision checklist item to an exam.',
    parameters: {
      type: 'object',
      properties: {
        exam_id: { type: 'string' },
        title: { type: 'string' },
      },
      required: ['exam_id', 'title'],
    },
    schema: z.object({
      exam_id: idSchema,
      title: z.string().trim().min(1).max(200),
    }).strict(),
    async run(args, user) {
      const [exam] = await query('SELECT id, title FROM exams WHERE id = ? AND user_id = ? LIMIT 1', [args.exam_id, user.id]);
      if (!exam) throw notFound('Exam not found');
      const [result] = await pool.execute(
        'INSERT INTO exam_revision_items (user_id, exam_id, title) VALUES (?, ?, ?)',
        [user.id, args.exam_id, args.title]
      );
      return {
        data: { created: true, item_id: String(result.insertId), exam_id: args.exam_id, title: args.title },
        mutatedPaths: ['/exams', '/dashboard'],
        links: [{ label: `Open ${exam.title}`, to: `/exams/${args.exam_id}` }],
      };
    },
  },
  {
    name: 'toggle_exam_revision_item',
    description: 'Mark an exam revision checklist item complete or incomplete.',
    parameters: {
      type: 'object',
      properties: {
        exam_id: { type: 'string' },
        item_id: { type: 'string' },
        completed: { type: 'boolean' },
      },
      required: ['exam_id', 'item_id', 'completed'],
    },
    schema: z.object({
      exam_id: idSchema,
      item_id: idSchema,
      completed: z.boolean(),
    }).strict(),
    async run(args, user) {
      const [result] = await pool.execute(
        'UPDATE exam_revision_items SET checked_at = ? WHERE id = ? AND exam_id = ? AND user_id = ?',
        [args.completed ? sqlNowUtc() : null, args.item_id, args.exam_id, user.id]
      );
      if (!result.affectedRows) throw notFound('Revision item not found');
      return {
        data: { updated: true, item_id: args.item_id, completed: args.completed },
        mutatedPaths: ['/exams', '/dashboard'],
        links: [{ label: 'Open Exam', to: `/exams/${args.exam_id}` }],
      };
    },
  },

  // ===================== NOTES =====================
  {
    name: 'list_notes',
    description: 'List or search notes for the user.',
    parameters: {
      type: 'object',
      properties: {
        q: { type: 'string' },
        include_archived: { type: 'boolean' },
        limit: { type: 'integer' },
      },
    },
    schema: z.object({
      q: z.string().trim().max(100).optional(),
      include_archived: z.boolean().default(false),
      limit: z.number().int().min(1).max(30).default(15),
    }).strict(),
    async run(args, user) {
      const where = ['user_id = ?'];
      const params = [user.id];
      if (!args.include_archived) where.push('archived = 0');
      if (args.q) {
        const escaped = args.q.replace(/[\\%_]/g, '\\$&');
        const term = `%${escaped}%`;
        where.push('(title LIKE ? OR content LIKE ? OR category LIKE ?)');
        params.push(term, term, term);
      }
      const rows = await query(
        `SELECT * FROM notes WHERE ${where.join(' AND ')} ORDER BY pinned DESC, updated_at DESC LIMIT ${toSqlLimit(args.limit, 15)}`,
        params
      );
      return {
        data: {
          notes: rows.map((row) => {
            const pub = publicNote(row);
            return {
              id: String(pub.id),
              title: pub.title,
              category: pub.category || null,
              tags: pub.tags,
              pinned: pub.pinned,
              favorite: pub.favorite,
              archived: pub.archived,
              content_version: pub.content_version,
              excerpt: stripHtml(pub.content).slice(0, 220),
              updated_at: pub.updated_at,
            };
          }),
        },
        links: [{ label: 'Open Notes', to: '/notes' }],
      };
    },
  },
  {
    name: 'create_note',
    description: 'Create a new note (content is sanitized automatically on the server).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        project_id: { type: 'string' },
        task_id: { type: 'string' },
        subject_id: { type: 'string' },
        goal_id: { type: 'string' },
      },
      required: ['title'],
    },
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      content: z.string().max(50000).default(''),
      category: z.string().trim().max(60).nullable().optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
      folder_id: idSchema.nullable().optional(),
      project_id: idSchema.nullable().optional(),
      task_id: idSchema.nullable().optional(),
      subject_id: idSchema.nullable().optional(),
      goal_id: idSchema.nullable().optional(),
      event_id: idSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      await assertOwnedNoteFolder(pool, user.id, args.folder_id ?? null);
      for (const field of ['project_id', 'task_id', 'subject_id', 'goal_id', 'event_id']) {
        if (args[field]) await assertOwnedNoteAssociation(pool, user.id, field, args[field]);
      }
      const cleanHtml = sanitizeNoteContent(args.content.includes('<') ? args.content : args.content.replaceAll('\n', '<br>'));
      const tags = normalizeNoteTags(args.tags);
      const [result] = await pool.execute(
        `INSERT INTO notes
           (user_id, title, content, category, tags, folder_id, project_id, task_id, subject_id, goal_id, event_id, pinned, favorite, archived, content_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 1)`,
        [
          user.id, args.title, cleanHtml, args.category ?? null, JSON.stringify(tags),
          args.folder_id ?? null, args.project_id ?? null, args.task_id ?? null,
          args.subject_id ?? null, args.goal_id ?? null, args.event_id ?? null,
        ]
      );
      return {
        data: { created: true, note: { id: String(result.insertId), title: args.title, category: args.category ?? null, tags } },
        mutatedPaths: ['/notes', '/dashboard'],
        links: [{ label: `Open "${args.title}"`, to: `/notes?note=${result.insertId}` }],
      };
    },
  },
  {
    name: 'update_note',
    description: 'Update a note title, content, category, or tags.',
    parameters: {
      type: 'object',
      properties: {
        note_id: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['note_id'],
    },
    schema: z.object({
      note_id: idSchema,
      title: z.string().trim().min(1).max(200).optional(),
      content: z.string().max(50000).optional(),
      category: z.string().trim().max(60).nullable().optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT * FROM notes WHERE id = ? AND user_id = ? LIMIT 1', [args.note_id, user.id]);
      if (!current) throw notFound('Note not found');
      const nextContent = args.content !== undefined
        ? sanitizeNoteContent(args.content.includes('<') ? args.content : args.content.replaceAll('\n', '<br>'))
        : current.content;
      const nextTags = args.tags !== undefined ? JSON.stringify(normalizeNoteTags(args.tags)) : current.tags;
      await pool.execute(
        `UPDATE notes SET title = ?, content = ?, category = ?, tags = ?, content_version = content_version + 1
         WHERE id = ? AND user_id = ?`,
        [
          args.title ?? current.title,
          nextContent,
          args.category !== undefined ? args.category : current.category,
          typeof nextTags === 'string' ? nextTags : JSON.stringify(nextTags || []),
          args.note_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, note_id: args.note_id, title: args.title ?? current.title },
        mutatedPaths: ['/notes', '/dashboard'],
        links: [{ label: 'Open Note', to: `/notes?note=${args.note_id}` }],
      };
    },
  },
  {
    name: 'update_note_state',
    description: 'Pin, favorite, or archive/unarchive a note.',
    parameters: {
      type: 'object',
      properties: {
        note_id: { type: 'string' },
        pinned: { type: 'boolean' },
        favorite: { type: 'boolean' },
        archived: { type: 'boolean' },
      },
      required: ['note_id'],
    },
    schema: z.object({
      note_id: idSchema,
      pinned: z.boolean().optional(),
      favorite: z.boolean().optional(),
      archived: z.boolean().optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT id, pinned, favorite, archived FROM notes WHERE id = ? AND user_id = ? LIMIT 1', [args.note_id, user.id]);
      if (!current) throw notFound('Note not found');
      await pool.execute(
        'UPDATE notes SET pinned = ?, favorite = ?, archived = ? WHERE id = ? AND user_id = ?',
        [
          args.pinned !== undefined ? (args.pinned ? 1 : 0) : current.pinned,
          args.favorite !== undefined ? (args.favorite ? 1 : 0) : current.favorite,
          args.archived !== undefined ? (args.archived ? 1 : 0) : current.archived,
          args.note_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, note_id: args.note_id },
        mutatedPaths: ['/notes', '/dashboard'],
        links: [{ label: 'Open Note', to: `/notes?note=${args.note_id}` }],
      };
    },
  },
  {
    name: 'delete_note',
    riskLevel: 'delete',
    description: 'Delete a note permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { note_id: { type: 'string' } },
      required: ['note_id'],
    },
    schema: z.object({ note_id: idSchema }).strict(),
    async preview(args, user) {
      const [row] = await query('SELECT id, title FROM notes WHERE id = ? AND user_id = ? LIMIT 1', [args.note_id, user.id]);
      if (!row) throw notFound('Note not found');
      return {
        summary: `Delete note "${row.title}" permanently`,
        impact: { type: 'note', id: String(row.id), title: row.title, permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM notes WHERE id = ? AND user_id = ?', [args.note_id, user.id]);
      if (!result.affectedRows) throw notFound('Note not found');
      return {
        data: { deleted: true, note_id: args.note_id },
        mutatedPaths: ['/notes', '/dashboard'],
        links: [{ label: 'Open Notes', to: '/notes' }],
      };
    },
  },

  // ===================== FINANCE =====================
  {
    name: 'get_finance_summary',
    description: 'Get monthly income, expense, net balance, category breakdown, and budget status for a month (YYYY-MM).',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM (defaults to current month).' },
        currency: { type: 'string', description: '3-letter currency code (defaults to user preference).' },
      },
    },
    schema: z.object({
      month: monthSchema.optional(),
      currency: currencySchema.optional(),
    }).strict(),
    async run(args, user) {
      const today = localDateInZone(new Date(), user.timezone || 'UTC');
      const month = args.month || today.slice(0, 7);
      const currency = args.currency || await getPreferredCurrency(user.id);
      const { start, end } = monthRange(month);
      const [totalsRows, categories, budgets] = await Promise.all([
        query(
          `SELECT
             COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income,
             COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense,
             COUNT(*) AS transaction_count
           FROM transactions
           WHERE user_id = ? AND savings_goal_id IS NULL AND currency = ?
             AND txn_date >= ? AND txn_date <= ?`,
          [user.id, currency, start, end]
        ),
        query(
          `SELECT category, type, CAST(SUM(amount) AS CHAR) AS total
           FROM transactions
           WHERE user_id = ? AND savings_goal_id IS NULL AND currency = ?
             AND txn_date >= ? AND txn_date <= ?
           GROUP BY category, type
           ORDER BY SUM(amount) DESC`,
          [user.id, currency, start, end]
        ),
        query(
          `SELECT id, category, CAST(amount AS CHAR) AS amount, currency
           FROM budgets WHERE user_id = ? AND month = ? AND currency = ?`,
          [user.id, month, currency]
        ),
      ]);
      const income = Number(totalsRows[0]?.income || 0);
      const expense = Number(totalsRows[0]?.expense || 0);
      const expenseByCat = new Map(categories.filter((c) => c.type === 'expense').map((c) => [c.category, Number(c.total)]));
      const budgetStatus = budgets.map((b) => {
        const spent = b.category === '*' ? expense : (expenseByCat.get(b.category) || 0);
        const limit = Number(b.amount || 0);
        const pct = limit > 0 ? Math.round((spent / limit) * 1000) / 10 : 0;
        return {
          id: String(b.id),
          category: b.category === '*' ? 'Overall' : b.category,
          monthly_limit: limit,
          spent,
          percent_used: pct,
          warning: pct >= BUDGET_WARNING_PERCENT && pct < 100,
          exceeded: pct >= 100,
        };
      });
      return {
        data: {
          month,
          currency,
          income,
          expense,
          net_balance: Math.round((income - expense) * 100) / 100,
          transaction_count: Number(totalsRows[0]?.transaction_count || 0),
          top_categories: categories.slice(0, 10),
          budgets: budgetStatus,
        },
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'list_transactions',
    description: 'List recent finance transactions filtered by month, type, or category.',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string' },
        type: { type: 'string', enum: ['income', 'expense'] },
        category: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
    schema: z.object({
      month: monthSchema.optional(),
      type: z.enum(['income', 'expense']).optional(),
      category: z.string().trim().max(80).optional(),
      limit: z.number().int().min(1).max(50).default(20),
    }).strict(),
    async run(args, user) {
      const where = ['user_id = ?', 'savings_goal_id IS NULL'];
      const params = [user.id];
      if (args.month) {
        const { start, end } = monthRange(args.month);
        where.push('txn_date >= ? AND txn_date <= ?');
        params.push(start, end);
      }
      if (args.type) {
        where.push('type = ?');
        params.push(args.type);
      }
      if (args.category) {
        where.push('category = ?');
        params.push(args.category);
      }
      const rows = await query(
        `SELECT id, type, CAST(amount AS CHAR) AS amount, category, currency, description, txn_date
         FROM transactions WHERE ${where.join(' AND ')}
         ORDER BY txn_date DESC, id DESC LIMIT ${toSqlLimit(args.limit, 20)}`,
        params
      );
      return {
        data: {
          transactions: rows.map((r) => ({ ...r, id: String(r.id), txn_date: String(r.txn_date).slice(0, 10) })),
        },
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'list_budgets',
    description: 'List monthly budgets for a given month.',
    parameters: {
      type: 'object',
      properties: { month: { type: 'string' } },
    },
    schema: z.object({ month: monthSchema.optional() }).strict(),
    async run(args, user) {
      const month = args.month || localDateInZone(new Date(), user.timezone || 'UTC').slice(0, 7);
      const rows = await query(
        `SELECT id, month, category, CAST(amount AS CHAR) AS monthly_limit, currency
         FROM budgets WHERE user_id = ? AND month = ? ORDER BY category = '*' DESC, category ASC`,
        [user.id, month]
      );
      return {
        data: { month, budgets: rows.map((b) => ({ ...b, id: String(b.id) })) },
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'list_savings_goals',
    description: 'List the user\'s savings goals and progress.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const rows = await query(
        `SELECT sg.id, sg.name, CAST(sg.target_amount AS CHAR) AS target_amount, CAST(sg.currency AS CHAR) AS currency, sg.deadline,
                CAST(COALESCE(sg.saved_amount, 0) + COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0) AS CHAR) AS saved_amount
         FROM savings_goals sg
         LEFT JOIN transactions t ON t.user_id = sg.user_id AND t.savings_goal_id = sg.id AND t.type = 'expense'
         WHERE sg.user_id = ? AND sg.archived_at IS NULL
         GROUP BY sg.id ORDER BY sg.deadline IS NULL, sg.deadline ASC`,
        [user.id]
      );
      return {
        data: { savings_goals: rows.map((r) => ({ ...r, id: String(r.id) })) },
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'create_transaction',
    riskLevel: 'financial',
    description: 'Record a financial income or expense transaction. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['income', 'expense'] },
        amount: { type: 'string', description: 'Positive decimal amount, e.g. "250.00"' },
        category: { type: 'string' },
        currency: { type: 'string', description: '3-letter currency code (optional)' },
        description: { type: 'string' },
        txn_date: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
      },
      required: ['type', 'amount', 'category'],
    },
    schema: z.object({
      type: z.enum(['income', 'expense']),
      amount: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(amountSchema),
      category: z.string().trim().min(1).max(80),
      currency: currencySchema.optional(),
      description: z.string().trim().max(300).nullable().optional(),
      txn_date: dateSchema.optional(),
    }).strict(),
    async preview(args, user) {
      const currency = args.currency || await getPreferredCurrency(user.id);
      const txnDate = args.txn_date || localDateInZone(new Date(), user.timezone || 'UTC');
      return {
        summary: `Record ${args.type} of ${currency} ${args.amount} under "${args.category}" on ${txnDate}${args.description ? ` (${args.description})` : ''}`,
        impact: { type: 'transaction', action: 'create', amount: args.amount, currency, category: args.category, txn_date: txnDate },
      };
    },
    async run(args, user) {
      const currency = args.currency || await getPreferredCurrency(user.id);
      const txnDate = args.txn_date || localDateInZone(new Date(), user.timezone || 'UTC');
      const [result] = await pool.execute(
        `INSERT INTO transactions (user_id, type, amount, category, currency, description, txn_date, savings_goal_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        [user.id, args.type, args.amount, args.category, currency, args.description ?? null, txnDate]
      );
      return {
        data: { created: true, transaction_id: String(result.insertId), type: args.type, amount: args.amount, currency, category: args.category, txn_date: txnDate },
        mutatedPaths: ['/finance', '/dashboard'],
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'update_transaction',
    riskLevel: 'financial',
    description: 'Update an existing financial transaction. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        transaction_id: { type: 'string' },
        type: { type: 'string', enum: ['income', 'expense'] },
        amount: { type: 'string' },
        category: { type: 'string' },
        description: { type: 'string' },
        txn_date: { type: 'string' },
      },
      required: ['transaction_id'],
    },
    schema: z.object({
      transaction_id: idSchema,
      type: z.enum(['income', 'expense']).optional(),
      amount: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(amountSchema).optional(),
      category: z.string().trim().min(1).max(80).optional(),
      description: z.string().trim().max(300).nullable().optional(),
      txn_date: dateSchema.optional(),
    }).strict(),
    async preview(args, user) {
      const current = await loadOwnedTransaction(user.id, args.transaction_id);
      return {
        summary: `Update transaction #${args.transaction_id} (${current.currency} ${current.amount} · ${current.category})`,
        impact: { type: 'transaction', action: 'update', id: args.transaction_id, changes: args },
      };
    },
    async run(args, user) {
      const current = await loadOwnedTransaction(user.id, args.transaction_id);
      await pool.execute(
        `UPDATE transactions SET type = ?, amount = ?, category = ?, description = ?, txn_date = ?
         WHERE id = ? AND user_id = ? AND savings_goal_id IS NULL`,
        [
          args.type ?? current.type,
          args.amount ?? current.amount,
          args.category ?? current.category,
          args.description !== undefined ? args.description : current.description,
          args.txn_date ?? String(current.txn_date).slice(0, 10),
          args.transaction_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, transaction_id: args.transaction_id },
        mutatedPaths: ['/finance', '/dashboard'],
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'delete_transaction',
    riskLevel: 'delete',
    description: 'Delete a financial transaction permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { transaction_id: { type: 'string' } },
      required: ['transaction_id'],
    },
    schema: z.object({ transaction_id: idSchema }).strict(),
    async preview(args, user) {
      const current = await loadOwnedTransaction(user.id, args.transaction_id);
      return {
        summary: `Delete ${current.type} transaction of ${current.currency} ${current.amount} (${current.category})`,
        impact: { type: 'transaction', action: 'delete', id: args.transaction_id, amount: current.amount, currency: current.currency, permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute(
        'DELETE FROM transactions WHERE id = ? AND user_id = ? AND savings_goal_id IS NULL',
        [args.transaction_id, user.id]
      );
      if (!result.affectedRows) throw notFound('Transaction not found');
      return {
        data: { deleted: true, transaction_id: args.transaction_id },
        mutatedPaths: ['/finance', '/dashboard'],
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'upsert_budget',
    riskLevel: 'financial',
    description: 'Create or update a monthly budget limit (use category="*" for overall budget). Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM' },
        category: { type: 'string', description: 'Category name or "*" for overall monthly budget' },
        monthly_limit: { type: 'string', description: 'Positive decimal limit' },
        currency: { type: 'string' },
      },
      required: ['category', 'monthly_limit'],
    },
    schema: z.object({
      month: monthSchema.optional(),
      category: z.string().trim().min(1).max(80),
      monthly_limit: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(amountSchema),
      currency: currencySchema.optional(),
    }).strict(),
    async preview(args, user) {
      const month = args.month || localDateInZone(new Date(), user.timezone || 'UTC').slice(0, 7);
      const currency = args.currency || await getPreferredCurrency(user.id);
      const label = args.category === '*' ? 'overall' : `"${args.category}"`;
      return {
        summary: `Set ${month} ${label} budget limit to ${currency} ${args.monthly_limit}`,
        impact: { type: 'budget', month, category: args.category, monthly_limit: args.monthly_limit, currency },
      };
    },
    async run(args, user) {
      const month = args.month || localDateInZone(new Date(), user.timezone || 'UTC').slice(0, 7);
      const currency = args.currency || await getPreferredCurrency(user.id);
      await pool.execute(
        `INSERT INTO budgets (user_id, month, category, amount, currency)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE amount = VALUES(amount), currency = VALUES(currency)`,
        [user.id, month, args.category, args.monthly_limit, currency]
      );
      return {
        data: { saved: true, month, category: args.category, monthly_limit: args.monthly_limit, currency },
        mutatedPaths: ['/finance', '/dashboard'],
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },
  {
    name: 'delete_budget',
    riskLevel: 'delete',
    description: 'Delete a monthly budget. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { budget_id: { type: 'string' } },
      required: ['budget_id'],
    },
    schema: z.object({ budget_id: idSchema }).strict(),
    async preview(args, user) {
      const [row] = await query('SELECT id, month, category, CAST(amount AS CHAR) AS monthly_limit, currency FROM budgets WHERE id = ? AND user_id = ? LIMIT 1', [args.budget_id, user.id]);
      if (!row) throw notFound('Budget not found');
      return {
        summary: `Delete ${row.month} budget for ${row.category === '*' ? 'Overall' : row.category} (${row.currency} ${row.monthly_limit})`,
        impact: { type: 'budget', id: String(row.id), permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM budgets WHERE id = ? AND user_id = ?', [args.budget_id, user.id]);
      if (!result.affectedRows) throw notFound('Budget not found');
      return {
        data: { deleted: true, budget_id: args.budget_id },
        mutatedPaths: ['/finance', '/dashboard'],
        links: [{ label: 'Open Finance', to: '/finance' }],
      };
    },
  },

  // ===================== DAILY REVIEWS =====================
  {
    name: 'get_daily_review',
    description: 'Retrieve a daily review and its completed/incomplete tasks snapshot for today or a past date.',
    parameters: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD (defaults to today).' } },
    },
    schema: z.object({ date: dateSchema.optional() }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const date = args.date || today;
      if (date > today) throw badRequest('Daily reviews cannot be created or read for future dates');
      const data = await loadDailyReviewDay(user.id, tz, date);
      return { data, links: [{ label: 'Open Daily Review', to: `/daily-review?date=${date}` }] };
    },
  },
  {
    name: 'save_daily_review',
    description: 'Save or update the user\'s daily review (mood 1–5, energy 1–5, reflection, tomorrow priorities).',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD (defaults to today; cannot be future).' },
        mood: { type: 'integer', description: '1 to 5' },
        energy: { type: 'integer', description: '1 to 5' },
        reflection: { type: 'string' },
        tomorrow_priorities: { type: 'array', items: { type: 'string' } },
      },
    },
    schema: z.object({
      date: dateSchema.optional(),
      mood: z.number().int().min(1).max(5).nullable().optional(),
      energy: z.number().int().min(1).max(5).nullable().optional(),
      reflection: z.string().trim().max(10000).nullable().optional(),
      tomorrow_priorities: z.array(z.string().trim().min(1).max(255)).max(10).optional(),
    }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const date = args.date || today;
      if (date > today) throw badRequest('Daily reviews cannot be created for future dates');
      const day = await loadDailyReviewDay(user.id, tz, date);
      const mood = args.mood !== undefined ? args.mood : day.review.mood;
      const energy = args.energy !== undefined ? args.energy : day.review.energy;
      const reflection = args.reflection !== undefined ? args.reflection : day.review.reflection;
      const priorities = args.tomorrow_priorities !== undefined ? args.tomorrow_priorities : day.review.tomorrow_priorities;
      await pool.execute(
        `INSERT INTO daily_reviews
           (user_id, review_date, mood, energy, reflection, completed_tasks, incomplete_tasks, tomorrow_priorities)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE mood = VALUES(mood), energy = VALUES(energy),
           reflection = VALUES(reflection), completed_tasks = VALUES(completed_tasks),
           incomplete_tasks = VALUES(incomplete_tasks), tomorrow_priorities = VALUES(tomorrow_priorities)`,
        [
          user.id, date, mood, energy, reflection,
          JSON.stringify(day.tasks.completed),
          JSON.stringify(day.tasks.incomplete),
          JSON.stringify(priorities),
        ]
      );
      return {
        data: { saved: true, date, mood, energy, reflection_length: String(reflection || '').length, tomorrow_priorities: priorities },
        mutatedPaths: ['/daily-review', '/dashboard'],
        links: [{ label: 'Open Daily Review', to: `/daily-review?date=${date}` }],
      };
    },
  },
];
