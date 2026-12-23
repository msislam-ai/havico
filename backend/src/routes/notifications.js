import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { NOTIFICATION_CATEGORIES } from '../services/notifications.js';
import { epochToZonedParts, sqlUtcToEpoch, zonedDateTimeToEpoch } from '../services/scheduler.js';

const router = Router();
router.use(requireAuth);

const notificationTypeSchema = z.enum([...NOTIFICATION_CATEGORIES, 'schedule', 'budget', 'system']);
const reminderCategorySchema = z.enum(NOTIFICATION_CATEGORIES);
const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm time');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid calendar date');
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(128).optional(),
  category: notificationTypeSchema.optional(),
  unread: z.enum(['true', 'false']).optional(),
}).strict();
const reminderListSchema = z.object({
  status: z.enum(['active', 'paused', 'cancelled', 'completed', 'all']).default('active'),
}).strict();
const recurrenceSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.number().int().min(1).max(365).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  ends_at: dateSchema.nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.frequency === 'weekly' && (!value.weekdays?.length || new Set(value.weekdays).size !== value.weekdays.length)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['weekdays'], message: 'Select unique days for weekly reminders' });
  }
});
const reminderFields = {
  category: reminderCategorySchema.default('general'),
  related_type: z.enum(['task', 'event', 'exam', 'goal', 'habit', 'project', 'focus']).nullable().optional(),
  related_id: z.union([z.literal(''), z.null(), idSchema]).transform((value) => value || null).optional().default(null),
  title: z.string().trim().min(1).max(200),
  message: z.string().trim().max(500).nullable().optional(),
  scheduled_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/),
  recurrence: recurrenceSchema.nullable().optional(),
};
const reminderCreateSchema = z.object(reminderFields).strict().superRefine(validateReminder);
const reminderUpdateSchema = z.object({
  ...reminderFields,
  category: reminderCategorySchema.optional(),
}).partial().strict()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .superRefine(validateReminder);
const reminderStatusSchema = z.object({ status: z.enum(['active', 'paused', 'cancelled']) }).strict();
const preferencesSchema = z.object({
  categories: z.record(z.boolean()).optional(),
  push_notifications_enabled: z.boolean().optional(),
  quiet_hours: z.object({
    enabled: z.boolean(),
    start: timeSchema.nullable(),
    end: timeSchema.nullable(),
  }).strict().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Provide at least one preference to update')
  .superRefine((value, context) => {
    if (value.categories) {
      for (const key of Object.keys(value.categories)) {
        if (!NOTIFICATION_CATEGORIES.includes(key)) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: ['categories', key], message: 'Unknown notification category' });
        }
      }
    }
    const quiet = value.quiet_hours;
    if (quiet?.enabled && (!quiet.start || !quiet.end || quiet.start === quiet.end)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['quiet_hours'], message: 'Set different quiet-hour start and end times' });
    }
  });

const RELATED_TABLES = {
  task: 'tasks',
  event: 'events',
  exam: 'exams',
  goal: 'goals',
  habit: 'habits',
  project: 'projects',
  focus: 'focus_sessions',
};

function validateReminder(data, context) {
  const relatedType = data.related_type;
  const relatedId = data.related_id;
  if ((relatedType && !relatedId) || (!relatedType && relatedId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['related_id'], message: 'Choose both a related feature and record' });
  }
}

function encodeCursor(row) {
  return Buffer.from(`${row.created_at}\n${row.id}`).toString('base64url');
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const [createdAt, id, ...extra] = decoded.split('\n');
    if (extra.length || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(createdAt) || !/^[1-9]\d{0,19}$/.test(id)) {
      throw new Error('Invalid cursor');
    }
    return { createdAt, id };
  } catch {
    throw badRequest('Invalid notification cursor');
  }
}

function publicPreferences(row) {
  let categories = row.notification_categories;
  if (typeof categories === 'string') categories = JSON.parse(categories);
  return {
    categories: categories || Object.fromEntries(NOTIFICATION_CATEGORIES.map((category) => [category, true])),
    push_notifications_enabled: Boolean(row.push_notifications_enabled),
    quiet_hours: {
      enabled: Boolean(row.quiet_hours_enabled),
      start: row.quiet_hours_start,
      end: row.quiet_hours_end,
      timezone_source: 'account',
    },
  };
}

function publicReminder(row) {
  const { user_id: _userId, ...fields } = row;
  let recurrence = row.recurrence;
  if (typeof recurrence === 'string') recurrence = JSON.parse(recurrence);
  return {
    ...fields,
    id: String(row.id),
    related_id: row.related_id == null ? null : String(row.related_id),
    recurrence,
  };
}

async function loadReminder(userId, reminderId, executor = pool) {
  const [rows] = await executor.execute(
    'SELECT * FROM user_reminders WHERE id = ? AND user_id = ? LIMIT 1',
    [reminderId, userId]
  );
  if (!rows[0]) throw notFound('Reminder not found');
  return publicReminder(rows[0]);
}

async function validateReminderLink(executor, userId, data) {
  if (!data.related_type || !data.related_id) return;
  const table = RELATED_TABLES[data.related_type];
  const [rows] = await executor.execute(
    `SELECT id FROM ${table} WHERE id = ? AND user_id = ? LIMIT 1`,
    [data.related_id, userId]
  );
  if (!rows[0]) throw notFound('Related item not found');
}

function reminderUtc(value, timezone) {
  const [date, time] = value.split('T');
  let epoch;
  try {
    epoch = zonedDateTimeToEpoch(date, time, timezone);
  } catch (error) {
    if (error instanceof RangeError) throw badRequest('Choose a valid date and time in your account timezone');
    throw error;
  }
  if (epoch <= Date.now()) throw badRequest('Choose a future delivery time');
  return new Date(epoch).toISOString().slice(0, 19).replace('T', ' ');
}

function validateRecurrenceEnd(recurrence, localDate) {
  if (recurrence?.ends_at && recurrence.ends_at < localDate) {
    throw badRequest('The repeat end date must be on or after the first reminder date');
  }
}

async function cancelPendingReminderJobs(executor, userId, reminderId) {
  await executor.execute(
    `UPDATE reminder_jobs SET status = 'cancelled', locked_until = NULL
     WHERE user_id = ? AND source_type = 'reminder' AND source_id = ?
       AND status IN ('pending','processing')`,
    [userId, reminderId]
  );
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = paginationSchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { limit, category, unread } = parsed.data;
    const cursor = decodeCursor(parsed.data.cursor);
    const clauses = ['user_id = ?'];
    const params = [req.user.id];
    if (category) {
      clauses.push('type = ?');
      params.push(category);
    }
    if (unread !== undefined) clauses.push(`read_at IS ${unread === 'true' ? '' : 'NOT '}NULL`);
    if (cursor) {
      clauses.push('(created_at < ? OR (created_at = ? AND id < ?))');
      params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const [rows, countRows] = await Promise.all([
      query(
        `SELECT id, type, title, body, link, due_at, read_at, created_at
         FROM notifications WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC, id DESC LIMIT ${toSqlLimit(limit + 1, 21)}`,
        params
      ),
      query('SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND read_at IS NULL', [req.user.id]),
    ]);
    const hasMore = rows.length > limit;
    const notifications = rows.slice(0, limit).map((item) => ({ ...item, id: String(item.id) }));
    res.json({
      notifications,
      unread_count: Number(countRows[0]?.unread || 0),
      next_cursor: hasMore ? encodeCursor(notifications.at(-1)) : null,
    });
  })
);

router.get(
  '/preferences',
  asyncHandler(async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT notification_categories, push_notifications_enabled, quiet_hours_enabled,
              TIME_FORMAT(quiet_hours_start, '%H:%i') AS quiet_hours_start,
              TIME_FORMAT(quiet_hours_end, '%H:%i') AS quiet_hours_end
       FROM user_preferences WHERE user_id = ?`,
      [req.user.id]
    );
    if (!rows[0]) throw notFound('Notification preferences not found');
    res.json({ preferences: publicPreferences(rows[0]), timezone: req.user.timezone });
  })
);

router.patch(
  '/preferences',
  asyncHandler(async (req, res) => {
    const parsed = preferencesSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const data = parsed.data;
    const [currentRows] = await pool.execute(
      'SELECT notification_categories, push_notifications_enabled, quiet_hours_enabled, quiet_hours_start, quiet_hours_end FROM user_preferences WHERE user_id = ?',
      [req.user.id]
    );
    const current = currentRows[0];
    if (!current) throw notFound('Notification preferences not found');
    const assignments = [];
    const values = [];
    if (data.categories) {
      let existing = current.notification_categories;
      if (typeof existing === 'string') existing = JSON.parse(existing);
      const categories = {
        ...Object.fromEntries(NOTIFICATION_CATEGORIES.map((category) => [category, true])),
        ...(existing || {}),
        ...data.categories,
      };
      assignments.push('notification_categories = CAST(? AS JSON)');
      values.push(JSON.stringify(categories));
    }
    if (data.push_notifications_enabled !== undefined) {
      assignments.push('push_notifications_enabled = ?');
      values.push(data.push_notifications_enabled ? 1 : 0);
    }
    if (data.quiet_hours) {
      assignments.push('quiet_hours_enabled = ?', 'quiet_hours_start = ?', 'quiet_hours_end = ?');
      values.push(
        data.quiet_hours.enabled ? 1 : 0,
        data.quiet_hours.enabled ? data.quiet_hours.start : null,
        data.quiet_hours.enabled ? data.quiet_hours.end : null
      );
    }
    await pool.execute(
      `UPDATE user_preferences SET ${assignments.join(', ')} WHERE user_id = ?`,
      [...values, req.user.id]
    );
    const [updated] = await pool.execute(
      `SELECT notification_categories, push_notifications_enabled, quiet_hours_enabled,
              TIME_FORMAT(quiet_hours_start, '%H:%i') AS quiet_hours_start,
              TIME_FORMAT(quiet_hours_end, '%H:%i') AS quiet_hours_end
       FROM user_preferences WHERE user_id = ?`,
      [req.user.id]
    );
    res.json({ preferences: publicPreferences(updated[0]), timezone: req.user.timezone });
  })
);

router.get(
  '/reminders',
  asyncHandler(async (req, res) => {
    const parsed = reminderListSchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const where = parsed.data.status === 'all' ? '' : ' AND status = ?';
    const params = parsed.data.status === 'all' ? [req.user.id] : [req.user.id, parsed.data.status];
    const reminders = await query(
      `SELECT * FROM user_reminders WHERE user_id = ?${where}
       ORDER BY scheduled_at ASC, id ASC LIMIT 200`,
      params
    );
    res.json({ reminders: reminders.map(publicReminder) });
  })
);

router.post(
  '/reminders',
  asyncHandler(async (req, res) => {
    const parsed = reminderCreateSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const data = parsed.data;
    validateRecurrenceEnd(data.recurrence, data.scheduled_at.slice(0, 10));
    const scheduledAt = reminderUtc(data.scheduled_at, req.user.timezone);
    await validateReminderLink(pool, req.user.id, data);
    const [result] = await pool.execute(
      `INSERT INTO user_reminders
         (user_id, category, related_type, related_id, title, message, scheduled_at, recurrence)
       VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS JSON))`,
      [
        req.user.id, data.category, data.related_type || null, data.related_id,
        data.title, data.message || null, scheduledAt,
        data.recurrence ? JSON.stringify(data.recurrence) : null,
      ]
    );
    res.status(201).json({ reminder: await loadReminder(req.user.id, String(result.insertId)) });
  })
);

router.patch(
  '/reminders/:id',
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    if (req.body.status !== undefined) {
      const parsed = reminderStatusSchema.safeParse(req.body);
      if (!parsed.success) throw parsed.error;
      const current = await loadReminder(req.user.id, id);
      if (current.status === 'completed' && parsed.data.status !== 'completed') {
        throw conflict('Completed reminders cannot be reopened');
      }
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.execute(
          'UPDATE user_reminders SET status = ? WHERE id = ? AND user_id = ?',
          [parsed.data.status, id, req.user.id]
        );
        if (parsed.data.status !== 'active') await cancelPendingReminderJobs(conn, req.user.id, id);
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
      res.json({ reminder: await loadReminder(req.user.id, id) });
      return;
    }
    const parsed = reminderUpdateSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const data = parsed.data;
    const current = await loadReminder(req.user.id, id);
    if (current.status === 'completed' || current.status === 'cancelled') {
      throw conflict('Only active or paused reminders can be edited');
    }
    const association = {
      related_type: data.related_type === undefined ? current.related_type : data.related_type,
      related_id: data.related_id === undefined ? current.related_id : data.related_id,
    };
    if ((association.related_type && !association.related_id) || (!association.related_type && association.related_id)) {
      throw badRequest('Choose both a related feature and record');
    }
    if (data.related_type !== undefined || data.related_id !== undefined) {
      await validateReminderLink(pool, req.user.id, association);
      data.related_type = association.related_type;
      data.related_id = association.related_id;
    }
    const nextRecurrence = data.recurrence === undefined ? current.recurrence : data.recurrence;
    const nextLocalDate = data.scheduled_at === undefined
      ? epochToZonedParts(sqlUtcToEpoch(current.scheduled_at), req.user.timezone).date
      : data.scheduled_at.slice(0, 10);
    validateRecurrenceEnd(nextRecurrence, nextLocalDate);
    if (data.scheduled_at !== undefined) data.scheduled_at = reminderUtc(data.scheduled_at, req.user.timezone);
    const columns = {
      category: 'category',
      related_type: 'related_type',
      related_id: 'related_id',
      title: 'title',
      message: 'message',
      scheduled_at: 'scheduled_at',
      recurrence: 'recurrence',
    };
    const entries = Object.entries(data);
    const assignments = entries.map(([key]) => key === 'recurrence' ? '`recurrence` = CAST(? AS JSON)' : `\`${columns[key]}\` = ?`);
    const values = entries.map(([key, value]) => {
      if (key === 'scheduled_at') return value;
      if (key === 'recurrence') return value ? JSON.stringify(value) : null;
      return value;
    });
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await cancelPendingReminderJobs(conn, req.user.id, id);
      await conn.execute(
        `UPDATE user_reminders SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
        [...values, id, req.user.id]
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    res.json({ reminder: await loadReminder(req.user.id, id) });
  })
);

router.delete(
  '/reminders/:id',
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    await loadReminder(req.user.id, id);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        `UPDATE user_reminders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status <> 'completed'`,
        [id, req.user.id]
      );
      await cancelPendingReminderJobs(conn, req.user.id, id);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    res.status(204).end();
  })
);

router.patch(
  '/read-all',
  asyncHandler(async (req, res) => {
    await pool.execute('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
    res.status(204).end();
  })
);

router.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const notificationId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'UPDATE notifications SET read_at = COALESCE(read_at, UTC_TIMESTAMP()) WHERE id = ? AND user_id = ?',
      [notificationId, req.user.id]
    );
    if (!result.affectedRows) throw notFound('Notification not found');
    res.status(204).end();
  })
);

router.delete(
  '/read',
  asyncHandler(async (req, res) => {
    const [result] = await pool.execute(
      'DELETE FROM notifications WHERE user_id = ? AND read_at IS NOT NULL',
      [req.user.id]
    );
    res.json({ deleted: Number(result.affectedRows) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const notificationId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'DELETE FROM notifications WHERE id = ? AND user_id = ?',
      [notificationId, req.user.id]
    );
    if (!result.affectedRows) throw notFound('Notification not found');
    res.status(204).end();
  })
);

export default router;
