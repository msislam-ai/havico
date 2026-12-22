import { localDateUtcBounds, localDayUtcBounds } from './focusTimer.js';
import { notFound } from '../utils/errors.js';

function addDays(date, amount) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export function studyPeriods(timeZone, weekStartsOn, now = new Date()) {
  const today = localDayUtcBounds(timeZone, now);
  const weekday = new Date(`${today.date}T00:00:00.000Z`).getUTCDay();
  const weekStartDate = addDays(today.date, -((weekday - weekStartsOn + 7) % 7));
  const weekEndDate = addDays(weekStartDate, 7);
  const monthStartDate = `${today.date.slice(0, 7)}-01`;
  const nextMonth = new Date(`${monthStartDate}T00:00:00.000Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const monthAfterDate = nextMonth.toISOString().slice(0, 10);

  return {
    today,
    week: {
      startDate: weekStartDate,
      endDate: weekEndDate,
      start: localDateUtcBounds(weekStartDate, timeZone).start,
      end: localDateUtcBounds(weekEndDate, timeZone).start,
    },
    month: {
      startDate: monthStartDate,
      endDate: monthAfterDate,
      start: localDateUtcBounds(monthStartDate, timeZone).start,
      end: localDateUtcBounds(monthAfterDate, timeZone).start,
    },
  };
}

export function localDateForInstant(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

export function topicProgressStatus(progressPercent) {
  if (progressPercent === 0) return 'not_started';
  if (progressPercent === 100) return 'done';
  return 'in_progress';
}

export async function loadOwnedSubject(executor, userId, subjectId, activeOnly = false) {
  const [rows] = await executor.execute(
    `SELECT * FROM study_subjects WHERE id = ? AND user_id = ?${activeOnly ? ' AND archived = 0' : ''}`,
    [subjectId, userId]
  );
  if (!rows[0]) throw notFound('Study subject not found');
  return rows[0];
}

export async function loadOwnedTopic(executor, userId, topicId, subjectId = null) {
  const [rows] = await executor.execute(
    `SELECT t.* FROM study_topics t
     JOIN study_subjects s ON s.id = t.subject_id AND s.user_id = t.user_id
     WHERE t.id = ? AND t.user_id = ?${subjectId === null ? '' : ' AND t.subject_id = ?'}`,
    subjectId === null ? [topicId, userId] : [topicId, userId, subjectId]
  );
  if (!rows[0]) throw notFound('Study topic not found');
  return rows[0];
}
