import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, conflict, notFound, unauthorized } from '../utils/errors.js';
import { WIDGET_KEYS, defaultWidgetRows } from '../services/widgetPresets.js';
import { createHash } from 'node:crypto';
import { firebaseAuth } from '../config/firebase.js';

const router = Router();
router.use(requireAuth);

const CATEGORIES = ['personal', 'student', 'freelancer', 'developer', 'business', 'event_manager', 'general', 'project_manager'];
const ACCOUNT_DELETE_CONFIRMATION = 'DELETE MY ACCOUNT';

const timezone = z.string().max(64).refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Unknown time zone');

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'Must be an http(s) URL')
  .nullable()
  .or(z.literal('').transform(() => null));

const profileSchema = z
  .object({
    full_name: z.string().trim().min(1).max(120),
    photo_url: optionalUrl,
    timezone,
    theme: z.enum(['light', 'dark', 'system']),
    primary_category: z.enum(CATEGORIES),
    interests: z.array(z.string().trim().min(1).max(40)).max(20),
  })
  .partial()
  .strict();

const preferencesSchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code'),
    daily_focus_target_min: z.number().int().min(5).max(1440),
    daily_study_target_min: z.number().int().min(5).max(1440),
    weekly_study_target_min: z.number().int().min(15).max(10080),
    pomodoro_focus_min: z.number().int().min(1).max(180),
    short_break_min: z.number().int().min(1).max(60),
    long_break_min: z.number().int().min(1).max(120),
    long_break_every: z.number().int().min(2).max(10),
    sound_enabled: z.boolean(),
    week_starts_on: z.number().int().min(0).max(6),
    date_format: z.enum(['locale', 'dmy', 'mdy', 'ymd']),
    time_format: z.enum(['12h', '24h']),
  })
  .partial()
  .strict();

const onboardingSchema = z.object({
  full_name: z.string().trim().min(1).max(120),
  photo_url: optionalUrl.optional(),
  timezone,
  theme: z.enum(['light', 'dark', 'system']),
  primary_category: z.enum(CATEGORIES),
  interests: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  daily_focus_target_min: z.number().int().min(5).max(1440).default(120),
  week_starts_on: z.number().int().min(0).max(6).default(6),
});
const accountDeleteSchema = z.object({ confirmation: z.literal(ACCOUNT_DELETE_CONFIRMATION) }).strict();
const exportQuerySchema = z.object({ format: z.enum(['json', 'csv']).default('json') }).strict();

const widgetsSchema = z.object({
  widgets: z
    .array(
      z.object({
        widget_key: z.enum(WIDGET_KEYS),
        visible: z.boolean(),
        position: z.number().int().min(0).max(100),
      })
    )
    .min(1)
    .max(WIDGET_KEYS.length),
}).superRefine(({ widgets }, ctx) => {
    if (new Set(widgets.map(({ widget_key }) => widget_key)).size !== widgets.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['widgets'], message: 'Widget keys must be unique' });
    }
});

const publicUser = ({ firebase_uid, ...rest }) => rest; // never send the Firebase UID to the browser

const toDbValue = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : Array.isArray(v) ? JSON.stringify(v) : v);

/** Column names come from our own zod schema keys (strict), never from raw request keys. */
async function updateRow(executor, table, keyColumn, keyValue, data) {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  if (!entries.length) return;
  const sets = entries.map(([col]) => `\`${col}\` = ?`).join(', ');
  await executor.execute(`UPDATE \`${table}\` SET ${sets} WHERE \`${keyColumn}\` = ?`, [
    ...entries.map(([, v]) => toDbValue(v)),
    keyValue,
  ]);
}

async function loadMe(userId) {
  const [user] = await query('SELECT * FROM users WHERE id = ?', [userId]);
  const [preferences] = await query('SELECT * FROM user_preferences WHERE user_id = ?', [userId]);
  return { user: publicUser(user), preferences };
}

async function loadWidgets(userId) {
  const [existing] = await pool.execute(
    'SELECT widget_key, position FROM user_widgets WHERE user_id = ? ORDER BY position',
    [userId]
  );
  const [user] = await pool.execute('SELECT primary_category FROM users WHERE id = ?', [userId]);
  const defaults = defaultWidgetRows(user?.primary_category);
  if (existing.length === 0) {
    for (const widget of defaults) {
      await pool.execute(
        `INSERT IGNORE INTO user_widgets (user_id, widget_key, position, visible) VALUES (?, ?, ?, ?)`,
        [userId, widget.widget_key, widget.position, widget.visible]
      );
    }
  } else {
    const known = new Set(existing.map((widget) => widget.widget_key));
    let position = Math.max(...existing.map((widget) => Number(widget.position))) + 1;
    for (const widget of defaults) {
      if (known.has(widget.widget_key)) continue;
      await pool.execute(
        `INSERT IGNORE INTO user_widgets (user_id, widget_key, position, visible) VALUES (?, ?, ?, ?)`,
        [userId, widget.widget_key, position++, widget.visible]
      );
    }
  }
  const [widgets] = await pool.execute(
    'SELECT widget_key, position, visible, size FROM user_widgets WHERE user_id = ? ORDER BY position, widget_key',
    [userId]
  );
  return widgets.map((widget) => ({ ...widget, visible: !!widget.visible }));
}

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    res.json(await loadMe(req.user.id));
  })
);

router.patch(
  '/me',
  validate(profileSchema),
  asyncHandler(async (req, res) => {
    await updateRow(pool, 'users', 'id', req.user.id, req.body);
    res.json(await loadMe(req.user.id));
  })
);

router.delete(
  '/me',
  validate(accountDeleteSchema),
  asyncHandler(async (req, res) => {
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(req.auth?.auth_time) || req.auth.auth_time > now + 30 || now - req.auth.auth_time > 300) {
      throw unauthorized('Please reauthenticate before deleting your account');
    }

    const uidHash = createHash('sha256').update(req.auth.uid).digest();
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(
        'INSERT IGNORE INTO deleted_firebase_uids (firebase_uid_hash) VALUES (?)',
        [uidHash]
      );
      const [result] = await connection.execute(
        'DELETE FROM users WHERE id = ? AND firebase_uid = ?',
        [req.user.id, req.auth.uid]
      );
      if (!result.affectedRows) throw notFound('Account not found');
      try {
        await firebaseAuth().deleteUser(req.auth.uid);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.status(204).end();
  })
);

router.patch(
  '/me/preferences',
  validate(preferencesSchema),
  asyncHandler(async (req, res) => {
    await updateRow(pool, 'user_preferences', 'user_id', req.user.id, req.body);
    res.json(await loadMe(req.user.id));
  })
);

router.post(
  '/me/onboarding',
  validate(onboardingSchema),
  asyncHandler(async (req, res) => {
    const { daily_focus_target_min, week_starts_on, ...profile } = req.body;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [existing] = await conn.execute('SELECT onboarded FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (existing[0]?.onboarded) throw conflict('Onboarding has already been completed');
      await updateRow(conn, 'users', 'id', req.user.id, { ...profile, onboarded: true });
      await updateRow(conn, 'user_preferences', 'user_id', req.user.id, { daily_focus_target_min, week_starts_on });
      // Personalise the dashboard: the category only picks the default layout.
      for (const w of defaultWidgetRows(profile.primary_category)) {
        await conn.execute(
          `INSERT INTO user_widgets (user_id, widget_key, position, visible) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE position = VALUES(position), visible = VALUES(visible)`,
          [req.user.id, w.widget_key, w.position, w.visible]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    res.json(await loadMe(req.user.id));
  })
);

const EXPORT_TABLES = [
  'user_preferences', 'user_widgets', 'tasks', 'subtasks', 'projects', 'project_milestones',
  'project_activity', 'goals', 'goal_milestones', 'habits', 'habit_logs', 'transactions',
  'finance_categories', 'budgets', 'savings_goals', 'study_subjects', 'study_topics',
  'study_sessions', 'focus_sessions', 'focus_timer_state', 'notes', 'note_folders', 'events',
  'event_occurrence_overrides', 'exams', 'exam_syllabus_topics', 'exam_revision_items',
  'schedules', 'schedule_occurrences', 'recovery_challenges', 'recovery_attempts',
  'recovery_attempt_pauses', 'recovery_logs', 'recovery_milestones', 'recovery_notes',
  'notifications', 'user_reminders', 'daily_reviews',
];

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

async function loadPersonalExport(userId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.execute(
      `SELECT email, full_name, photo_url, timezone, theme, primary_category, interests, onboarded, created_at, updated_at
       FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );
    if (!users[0]) throw notFound('Account not found');
    const datasets = { profile: users[0] };
    const [columns] = await connection.execute(
      `SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${EXPORT_TABLES.map(() => '?').join(',')})
       ORDER BY TABLE_NAME, ORDINAL_POSITION`,
      EXPORT_TABLES
    );
    const columnsByTable = new Map();
    for (const column of columns) {
      const key = column.TABLE_NAME;
      columnsByTable.set(key, [...(columnsByTable.get(key) || []), column]);
    }
    for (const table of EXPORT_TABLES) {
      const tableColumns = columnsByTable.get(table) || [];
      if (!tableColumns.length) throw new Error(`Export table is missing: ${table}`);
      const select = tableColumns.map(({ COLUMN_NAME: name, DATA_TYPE: type }) => (
        type === 'decimal' ? `CAST(\`${name}\` AS CHAR) AS \`${name}\`` : `\`${name}\``
      )).join(', ');
      const [rows] = await connection.execute(
        `SELECT ${select} FROM \`${table}\` WHERE user_id = ?`,
        [userId]
      );
      datasets[table] = rows;
    }
    await connection.commit();
    return datasets;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.get(
  '/me/export',
  asyncHandler(async (req, res) => {
    const parsed = exportQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const data = await loadPersonalExport(req.user.id);
    const date = new Date().toISOString().slice(0, 10);
    if (parsed.data.format === 'json') {
      res.attachment(`havico-export-${date}.json`).json(data);
      return;
    }
    const lines = [['dataset', 'record_id', 'record_json'].map(csvCell).join(',')];
    for (const [dataset, records] of Object.entries(data)) {
      const rows = Array.isArray(records) ? records : [records];
      for (const record of rows) {
        const id = record.id ?? record.review_date ?? record.user_id ?? '';
        lines.push([csvCell(dataset), csvCell(id), csvCell(JSON.stringify(record))].join(','));
      }
    }
    res
      .type('text/csv')
      .attachment(`havico-export-${date}.csv`)
      .send(`${lines.join('\r\n')}\r\n`);
  })
);

router.get(
  '/me/widgets',
  asyncHandler(async (req, res) => {
    res.json({ widgets: await loadWidgets(req.user.id) });
  })
);

router.put(
  '/me/widgets',
  validate(widgetsSchema),
  asyncHandler(async (req, res) => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const w of req.body.widgets) {
        await conn.execute(
          `INSERT INTO user_widgets (user_id, widget_key, position, visible) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE position = VALUES(position), visible = VALUES(visible)`,
          [req.user.id, w.widget_key, w.position, w.visible ? 1 : 0]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    const widgets = await query(
      'SELECT widget_key, position, visible, size FROM user_widgets WHERE user_id = ? ORDER BY position, widget_key',
      [req.user.id]
    );
    res.json({ widgets: widgets.map((w) => ({ ...w, visible: !!w.visible })) });
  })
);

export default router;
