import { query } from '../config/db.js';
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

function toIso(value) {
  return value ? new Date(sqlUtcToEpoch(value)).toISOString() : null;
}

function eventRangeStart(from, timeZone) {
  return addLocalDays(from, -31);
}

export async function getCalendarItems(userId, timeZone, from, to) {
  const fetchFrom = eventRangeStart(from, timeZone);
  const bounds = localDateRangeUtc(fetchFrom, to, timeZone);
  const [events, schedules] = await Promise.all([
    query(
      `SELECT * FROM events
       WHERE user_id = ? AND (
         (recurrence = 'none' AND starts_at < ? AND COALESCE(ends_at, starts_at) > ?)
         OR (recurrence <> 'none' AND starts_at < ?)
         OR (
           recurrence <> 'none' AND id IN (
             SELECT event_id FROM event_occurrence_overrides
             WHERE user_id = ? AND status = 'overridden'
               AND JSON_UNQUOTE(JSON_EXTRACT(override_data, '$.starts_at')) >= ?
               AND JSON_UNQUOTE(JSON_EXTRACT(override_data, '$.starts_at')) < ?
           )
         )
       )`,
      [userId, bounds.end, bounds.start, bounds.end, userId, bounds.start, bounds.end]
    ),
    query(
      `SELECT * FROM schedules
       WHERE user_id = ? AND (
         (COALESCE(recurrence_unit, 'none') = 'none' AND date BETWEEN ? AND ?)
         OR (COALESCE(recurrence_unit, 'none') <> 'none'
             AND (active_from IS NULL OR active_from <= ?)
             AND (active_until IS NULL OR active_until >= ?))
       )`,
      [userId, fetchFrom, to, to, fetchFrom]
    ),
  ]);
  const eventIds = events.map((event) => event.id);
  const scheduleIds = schedules.map((schedule) => schedule.id);
  const [overrides, completions] = await Promise.all([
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
          [userId, ...eventIds, fetchFrom, to, bounds.start, bounds.end]
        )
      : [],
    scheduleIds.length
      ? query(
          `SELECT schedule_id, occurrence_date, status
           FROM schedule_occurrences
           WHERE user_id = ? AND schedule_id IN (${scheduleIds.map(() => '?').join(',')})
             AND occurrence_date BETWEEN ? AND ?`,
          [userId, ...scheduleIds, fetchFrom, to]
        )
      : [],
  ]);

  const overridesByEvent = new Map();
  for (const item of overrides) {
    const key = String(item.event_id);
    if (!overridesByEvent.has(key)) overridesByEvent.set(key, []);
    overridesByEvent.get(key).push(item);
  }
  const completionsBySchedule = new Map();
  for (const item of completions) {
    const key = String(item.schedule_id);
    if (!completionsBySchedule.has(key)) completionsBySchedule.set(key, []);
    completionsBySchedule.get(key).push(item);
  }

  const rows = [
    ...events.flatMap((event) => expandEventOccurrences(
      event,
      fetchFrom,
      to,
      timeZone,
      overridesByEvent.get(String(event.id)) || []
    )),
    ...schedules.flatMap((schedule) => expandScheduleOccurrences(
      schedule,
      from,
      to,
      timeZone,
      completionsBySchedule.get(String(schedule.id)) || []
    )),
  ];

  const [tasks, exams] = await Promise.all([
    query(
      `SELECT id, title, description, status, priority, due_date, completed_at
       FROM tasks WHERE user_id = ? AND due_date BETWEEN ? AND ?`,
      [userId, from, to]
    ),
    query(
      `SELECT id, title, notes, syllabus, instructions, exam_date, exam_time, preparation, priority, subject_id
       FROM exams WHERE user_id = ? AND exam_date BETWEEN ? AND ?`,
      [userId, from, to]
    ),
  ]);

  for (const task of tasks) {
    const boundsForDay = localDateRangeUtc(task.due_date, task.due_date, timeZone);
    rows.push({
      id: `task:${task.id}:${task.due_date}`,
      kind: 'task',
      source_id: String(task.id),
      occurrence_date: task.due_date,
      title: task.title,
      description: task.description,
      category: 'task',
      color: null,
      starts_at: boundsForDay.start,
      ends_at: boundsForDay.end,
      all_day: true,
      status: task.status,
      priority: task.priority,
      completed: task.status === 'completed',
      read_only: true,
    });
  }

  for (const exam of exams) {
    const examHasPassed = exam.exam_date < localDateInZone(new Date(), timeZone);
    const start = exam.exam_time
      ? utcDateTime(zonedDateTimeToEpoch(exam.exam_date, exam.exam_time, timeZone))
      : localDateRangeUtc(exam.exam_date, exam.exam_date, timeZone).start;
    const end = exam.exam_time
      ? utcDateTime(sqlUtcToEpoch(start) + 60 * 60 * 1000)
      : localDateRangeUtc(exam.exam_date, exam.exam_date, timeZone).end;
    rows.push({
      id: `exam:${exam.id}:${exam.exam_date}`,
      kind: 'exam',
      source_id: String(exam.id),
      occurrence_date: exam.exam_date,
      title: exam.title,
      description: exam.instructions || exam.syllabus || exam.notes,
      category: 'exam',
      color: null,
      starts_at: start,
      ends_at: end,
      all_day: !exam.exam_time,
      status: examHasPassed ? 'completed' : 'scheduled',
      priority: exam.priority,
      subject_id: exam.subject_id === null ? null : Number(exam.subject_id),
      completed: examHasPassed,
      link: `/exams/${exam.id}`,
      read_only: true,
    });
  }

  return rows
    .map((item) => ({
      ...item,
      starts_at: toIso(item.starts_at),
      ends_at: toIso(item.ends_at),
    }))
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.title.localeCompare(b.title));
}
