import { isMockDb, pool, query, toSqlLimit } from '../config/db.js';
import { firebaseMessaging } from '../config/firebase.js';
import { examReminderDueAt } from './examPlanner.js';
import {
  addLocalDays,
  expandEventOccurrences,
  expandScheduleOccurrences,
  localDateInZone,
  localDateRangeUtc,
  sqlUtcToEpoch,
  utcDateTime,
  zonedDateTimeToEpoch,
} from './scheduler.js';
import {
  categoryEnabled,
  expandUserReminderOccurrences,
  quietHoursEndEpoch,
} from './notifications.js';

const HORIZON_DAYS = 8;
const MAX_ATTEMPTS = 8;
const BATCH_SIZE = 20;
const WORKER_INTERVAL_MS = 30_000;
const RELATED_TABLES = {
  task: 'tasks',
  event: 'events',
  exam: 'exams',
  goal: 'goals',
  habit: 'habits',
  project: 'projects',
  focus: 'focus_sessions',
};

export function retryDelaySeconds(attempts) {
  return Math.min(3600, 15 * (2 ** Math.max(0, attempts - 1)));
}

function isInvalidToken(err) {
  return ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(err.code);
}

function formatSql(epoch) {
  return utcDateTime(epoch);
}

async function insertJobs(rows) {
  const size = 250;
  for (let offset = 0; offset < rows.length; offset += size) {
    const batch = rows.slice(offset, offset + size);
    const values = batch.map(() => '(?, ?, ?, ?, ?, ?)').join(',');
    await pool.execute(
      `INSERT INTO reminder_jobs
         (user_id, source_type, source_id, occurrence_key, due_at, status)
       VALUES ${values}
       ON DUPLICATE KEY UPDATE
         due_at = IF(status = 'cancelled', VALUES(due_at), due_at),
         status = IF(status = 'cancelled', 'pending', status)`,
      batch.flatMap((job) => [
        job.user_id, job.source_type, job.source_id, job.occurrence_key, job.due_at, 'pending',
      ])
    );
  }
}

async function materializeReminderJobs(now = Date.now()) {
  const users = await query('SELECT id, timezone FROM users');
  const jobs = [];
  for (const user of users) {
    const from = localDateInZone(new Date(now), user.timezone);
    const to = addLocalDays(from, HORIZON_DAYS);
    const reminderFrom = addLocalDays(from, -HORIZON_DAYS);
    const examTo = addLocalDays(from, 255);
    const utcRange = localDateRangeUtc(from, to, user.timezone);
    const [events, schedules, exams, userReminders] = await Promise.all([
      query(
        `SELECT * FROM events
         WHERE user_id = ? AND remind_before_min IS NOT NULL
           AND (
             (recurrence = 'none' AND starts_at > ? AND starts_at < ?)
             OR (recurrence <> 'none' AND (
               (
                 starts_at < ? AND (recurrence_until IS NULL OR recurrence_until >= ?)
               ) OR id IN (
                   SELECT event_id FROM event_occurrence_overrides
                   WHERE user_id = ? AND status = 'overridden'
                     AND JSON_UNQUOTE(JSON_EXTRACT(override_data, '$.starts_at')) >= ?
                     AND JSON_UNQUOTE(JSON_EXTRACT(override_data, '$.starts_at')) < ?
               )
             ))
           )`,
        [user.id, formatSql(now), utcRange.end, utcRange.end, from, user.id, utcRange.start, utcRange.end]
      ),
      query(
        `SELECT * FROM schedules
         WHERE user_id = ? AND remind_before_min IS NOT NULL
           AND (
             (COALESCE(recurrence_unit, 'none') = 'none' AND date BETWEEN ? AND ?)
             OR (COALESCE(recurrence_unit, 'none') <> 'none'
                 AND (active_from IS NULL OR active_from <= ?)
                 AND (active_until IS NULL OR active_until >= ?))
           )`,
        [user.id, from, to, to, from]
      ),
      query(
        `SELECT id, title, exam_date, exam_time, remind_days_before
         FROM exams
         WHERE user_id = ? AND remind_days_before IS NOT NULL
           AND exam_date BETWEEN ? AND ?`,
        [user.id, from, examTo]
      ),
      query(
        `SELECT * FROM user_reminders
         WHERE user_id = ? AND status = 'active' AND scheduled_at <= ?`,
        [user.id, utcRange.end]
      ),
    ]);

    const eventIds = events.map((event) => event.id);
    const scheduleIds = schedules.map((schedule) => schedule.id);
    const [overrides, scheduleOccurrences] = await Promise.all([
      eventIds.length
          ? query(
          `SELECT event_id, occurrence_date, status, override_data
           FROM event_occurrence_overrides
           WHERE user_id = ? AND event_id IN (${eventIds.map(() => '?').join(',')})
             AND (
               occurrence_date BETWEEN ? AND ?
               OR (
                 status = 'overridden'
                 AND JSON_UNQUOTE(JSON_EXTRACT(override_data, '$.starts_at')) >= ?
                 AND JSON_UNQUOTE(JSON_EXTRACT(override_data, '$.starts_at')) < ?
               )
             )`,
          [user.id, ...eventIds, from, to, utcRange.start, utcRange.end]
        )
        : [],
      scheduleIds.length
        ? query(
          `SELECT schedule_id, occurrence_date, status
           FROM schedule_occurrences
           WHERE user_id = ? AND schedule_id IN (${scheduleIds.map(() => '?').join(',')})
             AND occurrence_date BETWEEN ? AND ?`,
          [user.id, ...scheduleIds, from, to]
        )
        : [],
    ]);
    const overridesByEvent = new Map();
    for (const override of overrides) {
      const key = String(override.event_id);
      if (!overridesByEvent.has(key)) overridesByEvent.set(key, []);
      overridesByEvent.get(key).push(override);
    }
    const occurrencesBySchedule = new Map();
    for (const occurrence of scheduleOccurrences) {
      const key = String(occurrence.schedule_id);
      if (!occurrencesBySchedule.has(key)) occurrencesBySchedule.set(key, []);
      occurrencesBySchedule.get(key).push(occurrence);
      if (occurrence.status !== 'scheduled') {
        await pool.execute(
          `UPDATE reminder_jobs SET status = 'cancelled', locked_until = NULL
           WHERE user_id = ? AND source_type = 'schedule' AND source_id = ? AND occurrence_key = ?
             AND status IN ('pending','processing')`,
          [user.id, occurrence.schedule_id, occurrence.occurrence_date]
        );
      }
    }

    for (const event of events) {
      const occurrences = expandEventOccurrences(
        event,
        from,
        to,
        user.timezone,
        overridesByEvent.get(String(event.id)) || []
      );
      for (const occurrence of occurrences) {
        if (occurrence.reminder_minutes === null || sqlUtcToEpoch(occurrence.starts_at) <= now) continue;
        jobs.push({
          user_id: user.id,
          source_type: 'event',
          source_id: event.id,
          occurrence_key: occurrence.occurrence_date,
          due_at: formatSql(sqlUtcToEpoch(occurrence.starts_at) - Number(occurrence.reminder_minutes) * 60_000),
        });
      }
    }

    for (const schedule of schedules) {
      const occurrences = expandScheduleOccurrences(
        schedule,
        from,
        to,
        user.timezone,
        occurrencesBySchedule.get(String(schedule.id)) || []
      );
      for (const occurrence of occurrences) {
        if (occurrence.status !== 'scheduled' || occurrence.reminder_minutes === null || sqlUtcToEpoch(occurrence.starts_at) <= now) continue;
        jobs.push({
          user_id: user.id,
          source_type: 'schedule',
          source_id: schedule.id,
          occurrence_key: occurrence.occurrence_date,
          due_at: formatSql(sqlUtcToEpoch(occurrence.starts_at) - Number(occurrence.reminder_minutes) * 60_000),
        });
      }
    }

    for (const exam of exams) {
      const examStart = exam.exam_time
        ? zonedDateTimeToEpoch(exam.exam_date, exam.exam_time, user.timezone)
        : sqlUtcToEpoch(localDateRangeUtc(exam.exam_date, exam.exam_date, user.timezone).start);
      if (examStart <= now) continue;
      jobs.push({
        user_id: user.id,
        source_type: 'exam',
        source_id: exam.id,
        occurrence_key: exam.exam_date,
        due_at: examReminderDueAt(exam, user.timezone),
      });
    }

    for (const reminder of userReminders) {
      for (const occurrence of expandUserReminderOccurrences(reminder, user.timezone, reminderFrom, to)) {
        jobs.push({
          user_id: user.id,
          source_type: 'reminder',
          source_id: reminder.id,
          occurrence_key: occurrence.occurrence_key,
          due_at: occurrence.scheduled_at,
        });
      }
    }
  }
  if (jobs.length) await insertJobs(jobs);
}

export async function claimJobs(executor = pool) {
  const conn = await executor.getConnection();
  try {
    await conn.beginTransaction();
    const batchLimit = toSqlLimit(BATCH_SIZE, 25);
    const [jobs] = await conn.execute(
      `SELECT * FROM reminder_jobs
       WHERE (status = 'pending' AND due_at <= UTC_TIMESTAMP())
          OR (status = 'processing' AND locked_until <= UTC_TIMESTAMP())
       ORDER BY due_at, id
       LIMIT ${batchLimit}
       FOR UPDATE SKIP LOCKED`
    );
    if (jobs.length) {
      const ids = jobs.map((job) => job.id);
      await conn.execute(
        `UPDATE reminder_jobs
         SET status = 'processing', attempts = attempts + 1,
             locked_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE)
         WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids
      );
    }
    await conn.commit();
    return jobs.map((job) => ({ ...job, attempts: Number(job.attempts) + 1 }));
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function loadReminderDetails(job) {
  if (job.source_type === 'reminder') {
    const [reminder] = await query(
      `SELECT id, category, title, message, related_type, related_id, recurrence
       FROM user_reminders
       WHERE id = ? AND user_id = ? AND status = 'active'
       LIMIT 1`,
      [job.source_id, job.user_id]
    );
    if (!reminder) return null;
    if (reminder.related_type && reminder.related_id) {
      const table = RELATED_TABLES[reminder.related_type];
      if (!table) return null;
      const [related] = await query(
        `SELECT id FROM ${table} WHERE id = ? AND user_id = ? LIMIT 1`,
        [reminder.related_id, job.user_id]
      );
      if (!related) return null;
    }
    const route = {
      task: '/tasks',
      event: '/calendar',
      exam: `/exams/${reminder.related_id}`,
      goal: `/goals/${reminder.related_id}`,
      habit: '/habits',
      project: `/projects/${reminder.related_id}`,
      focus: '/focus',
    }[reminder.related_type] || '/notifications';
    return {
      title: reminder.title,
      body: reminder.message,
      notification_type: reminder.category,
      source_type: 'reminder',
      route,
    };
  }
  if (job.source_type === 'event') {
    const [rows] = await Promise.all([
      query(
        `SELECT e.title, o.override_data, u.timezone
         FROM events e
         INNER JOIN users u ON u.id = e.user_id
         LEFT JOIN event_occurrence_overrides o
           ON o.event_id = e.id AND o.user_id = e.user_id AND o.occurrence_date = ?
         WHERE e.id = ? AND e.user_id = ? AND (o.status IS NULL OR o.status <> 'cancelled')
         LIMIT 1`,
        [job.occurrence_key, job.source_id, job.user_id]
      ),
    ]);
    const row = rows[0];
    if (!row) return null;
    const data = typeof row.override_data === 'string' ? JSON.parse(row.override_data) : row.override_data || {};
    return {
      title: Object.prototype.hasOwnProperty.call(data, 'title') ? data.title : row.title,
      notification_type: 'event',
      body: 'Your scheduled event is coming up.',
      source_type: 'event',
      occurrence_date: data.starts_at
        ? localDateInZone(new Date(sqlUtcToEpoch(data.starts_at)), row.timezone)
        : job.occurrence_key,
      route: `/calendar?date=${job.occurrence_key}`,
    };
  }
  if (job.source_type === 'exam') {
    const [exam] = await query(
      `SELECT e.title, DATE_FORMAT(e.exam_date, '%Y-%m-%d') AS exam_date,
              TIME_FORMAT(e.exam_time, '%H:%i:%s') AS exam_time,
              e.remind_days_before, u.timezone
       FROM exams e
       INNER JOIN users u ON u.id = e.user_id
       WHERE e.id = ? AND e.user_id = ? AND e.exam_date = ?
         AND e.remind_days_before IS NOT NULL
       LIMIT 1`,
      [job.source_id, job.user_id, job.occurrence_key]
    );
    if (!exam) return null;
    if (examReminderDueAt(exam, exam.timezone) !== formatSql(sqlUtcToEpoch(job.due_at))) return null;
    return {
      title: exam.title,
      notification_type: 'exam',
      body: 'Your exam is coming up.',
      source_type: 'exam',
      occurrence_date: exam.exam_date,
      route: `/exams/${job.source_id}`,
    };
  }
  const [schedule] = await query(
    `SELECT s.title, s.user_id
     FROM schedules s
     LEFT JOIN schedule_occurrences o
       ON o.schedule_id = s.id AND o.user_id = s.user_id AND o.occurrence_date = ?
     WHERE s.id = ? AND s.user_id = ? AND (o.status IS NULL OR o.status = 'scheduled')
     LIMIT 1`,
    [job.occurrence_key, job.source_id, job.user_id]
  );
  if (!schedule) return null;
  return {
    title: schedule.title,
    notification_type: 'event',
    body: 'Your scheduled activity is coming up.',
    source_type: 'schedule',
    occurrence_date: job.occurrence_key,
    route: `/calendar?date=${job.occurrence_key}`,
  };
}

async function ensureInboxNotification(job, details) {
  const refKey = `${job.source_type}:${job.source_id}:${job.occurrence_key}`.slice(0, 80);
  await pool.execute(
    `INSERT IGNORE INTO notifications (user_id, type, title, body, link, ref_key, due_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      job.user_id,
      details.notification_type,
      `${details.title} reminder`,
      details.body || `Your scheduled ${job.source_type} is coming up. Open Havico to view it.`,
      details.route || `/calendar?date=${details.occurrence_date}`,
      refKey,
      job.due_at,
    ]
  );
  return refKey;
}

async function deliverToSubscription(job, subscription, details) {
  try {
    await firebaseMessaging().send({
      token: subscription.token,
      data: { type: 'scheduler-reminder', route: details.route || '/calendar' },
      webpush: { headers: { TTL: '86400' } },
    });
    await pool.execute(
      `UPDATE reminder_deliveries
       SET status = 'sent', attempts = attempts + 1, sent_at = UTC_TIMESTAMP(), last_error = NULL
       WHERE reminder_job_id = ? AND push_subscription_id = ?`,
      [job.id, subscription.id]
    );
    return null;
  } catch (err) {
    if (isInvalidToken(err)) {
      await pool.execute(
        `UPDATE reminder_deliveries
         SET status = 'failed', attempts = attempts + 1, last_error = ?
         WHERE reminder_job_id = ? AND push_subscription_id = ?`,
        [String(err.message).slice(0, 500), job.id, subscription.id]
      );
      await pool.execute('DELETE FROM push_subscriptions WHERE id = ?', [subscription.id]);
      return null;
    }
    const nextAttempt = Number(subscription.attempts || 0) + 1;
    await pool.execute(
      `UPDATE reminder_deliveries
       SET status = ?, attempts = attempts + 1, last_error = ?
       WHERE reminder_job_id = ? AND push_subscription_id = ?`,
      [nextAttempt >= MAX_ATTEMPTS ? 'failed' : 'pending', String(err.message).slice(0, 500), job.id, subscription.id]
    );
    return nextAttempt >= MAX_ATTEMPTS ? null : err;
  }
}

async function processJob(job) {
  try {
    const details = await loadReminderDetails(job);
    if (!details) {
      await pool.execute("UPDATE reminder_jobs SET status = 'cancelled', locked_until = NULL WHERE id = ?", [job.id]);
      return;
    }
    const [state] = await query('SELECT status FROM reminder_jobs WHERE id = ?', [job.id]);
    if (state?.status !== 'processing') return;
    const [deliveryPreferences] = await query(
      `SELECT p.notification_categories, p.push_notifications_enabled, p.quiet_hours_enabled,
              TIME_FORMAT(p.quiet_hours_start, '%H:%i') AS quiet_hours_start,
              TIME_FORMAT(p.quiet_hours_end, '%H:%i') AS quiet_hours_end,
              u.timezone
       FROM user_preferences p
       INNER JOIN users u ON u.id = p.user_id
       WHERE p.user_id = ?`,
      [job.user_id]
    );
    if (!deliveryPreferences || !categoryEnabled(deliveryPreferences, details.notification_type)) {
      await pool.execute(
        `UPDATE reminder_deliveries SET status = 'cancelled', last_error = 'Notification category disabled'
         WHERE reminder_job_id = ? AND status = 'pending'`,
        [job.id]
      );
      await pool.execute(
        `UPDATE reminder_jobs SET status = 'done', locked_until = NULL
         WHERE id = ? AND status = 'processing'`,
        [job.id]
      );
      if (job.source_type === 'reminder') {
        await pool.execute(
          `UPDATE user_reminders SET status = 'completed'
           WHERE id = ? AND user_id = ? AND recurrence IS NULL AND status = 'active'`,
          [job.source_id, job.user_id]
        );
      }
      return;
    }
    if (deliveryPreferences.quiet_hours_enabled) {
      const endEpoch = quietHoursEndEpoch(
        Date.now(),
        deliveryPreferences.timezone,
        deliveryPreferences.quiet_hours_start,
        deliveryPreferences.quiet_hours_end
      );
      if (endEpoch) {
        await pool.execute(
          `UPDATE reminder_jobs SET status = 'pending', due_at = ?, locked_until = NULL
           WHERE id = ? AND status = 'processing'`,
          [formatSql(endEpoch), job.id]
        );
        return;
      }
    }
    await ensureInboxNotification(job, details);
    if (!deliveryPreferences.push_notifications_enabled) {
      await pool.execute(
        `UPDATE reminder_deliveries SET status = 'cancelled', last_error = 'Push notifications disabled'
         WHERE reminder_job_id = ? AND status = 'pending'`,
        [job.id]
      );
    }
    const subscriptions = deliveryPreferences.push_notifications_enabled ? await query(
      'SELECT id, token, 0 AS attempts FROM push_subscriptions WHERE user_id = ?',
      [job.user_id]
    ) : [];
    for (const subscription of subscriptions) {
      await pool.execute(
        `INSERT IGNORE INTO reminder_deliveries (reminder_job_id, push_subscription_id)
         VALUES (?, ?)`,
        [job.id, subscription.id]
      );
    }
    const pending = await query(
      `SELECT d.push_subscription_id AS id, d.attempts, s.token
       FROM reminder_deliveries d
       INNER JOIN push_subscriptions s ON s.id = d.push_subscription_id
       WHERE d.reminder_job_id = ? AND d.status = 'pending'`,
      [job.id]
    );
    const errors = [];
    for (const delivery of pending) {
      const err = await deliverToSubscription(job, delivery, details);
      if (err) errors.push(err);
    }
    const [counts] = await query(
      `SELECT
         COALESCE(SUM(status = 'pending'), 0) AS pending,
         COALESCE(SUM(status = 'failed'), 0) AS failed
       FROM reminder_deliveries WHERE reminder_job_id = ?`,
      [job.id]
    );
    if (Number(counts.pending) > 0) {
      const delay = retryDelaySeconds(job.attempts);
      await pool.execute(
        `UPDATE reminder_jobs SET status = 'pending', due_at = ?, locked_until = NULL,
           last_error = ? WHERE id = ? AND status = 'processing'`,
        [
          utcDateTime(Date.now() + delay * 1000),
          errors.map((err) => err.message).join('; ').slice(0, 500) || null,
          job.id,
        ]
      );
    } else {
      const nextStatus = Number(counts.failed) ? 'failed' : 'done';
      await pool.execute(
        `UPDATE reminder_jobs SET status = ?, sent_at = UTC_TIMESTAMP(), locked_until = NULL, last_error = NULL
         WHERE id = ? AND status = 'processing'`,
        [nextStatus, job.id]
      );
      if (job.source_type === 'reminder') {
        await pool.execute(
          `UPDATE user_reminders SET status = 'completed'
           WHERE id = ? AND user_id = ? AND recurrence IS NULL AND status = 'active'`,
          [job.source_id, job.user_id]
        );
      }
    }
  } catch (err) {
    const failed = job.attempts >= MAX_ATTEMPTS;
    const delay = retryDelaySeconds(job.attempts);
    await pool.execute(
      `UPDATE reminder_jobs SET status = ?, due_at = ?, locked_until = NULL, last_error = ?
       WHERE id = ? AND status = 'processing'`,
      [
        failed ? 'failed' : 'pending',
        utcDateTime(Date.now() + delay * 1000),
        String(err.message).slice(0, 500),
        job.id,
      ]
    );
    if (failed && job.source_type === 'reminder') {
      await pool.execute(
        `UPDATE user_reminders SET status = 'completed'
         WHERE id = ? AND user_id = ? AND recurrence IS NULL AND status = 'active'`,
        [job.source_id, job.user_id]
      );
    }
    console.error(`Reminder job ${job.id} failed${failed ? ' permanently' : ''}:`, err.message);
  }
}

export async function runReminderWorkerOnce() {
  if (isMockDb) return;
  await materializeReminderJobs();
  const jobs = await claimJobs();
  await Promise.all(jobs.map(processJob));
}

export function startReminderWorker() {
  if (isMockDb) return () => {};
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await runReminderWorkerOnce();
    } catch (err) {
      console.error('Reminder worker cycle failed:', err);
    } finally {
      running = false;
    }
  };
  void run();
  const interval = setInterval(run, WORKER_INTERVAL_MS);
  interval.unref();
  return () => clearInterval(interval);
}
