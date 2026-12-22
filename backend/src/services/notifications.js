import {
  addLocalDays,
  epochToZonedParts,
  localWeekday,
  sqlUtcToEpoch,
  zonedDateTimeToEpoch,
} from './scheduler.js';

export const NOTIFICATION_CATEGORIES = [
  'task', 'event', 'exam', 'goal', 'habit', 'project', 'focus', 'general',
];

const DAY_MS = 24 * 60 * 60 * 1000;

function parseJson(value, fallback) {
  if (value == null) return fallback;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function addMonths(date, amount, anchorDay) {
  const [year, month] = date.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + amount, 1));
  const targetYear = target.getUTCFullYear();
  const targetMonth = target.getUTCMonth() + 1;
  const day = Math.min(anchorDay, new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate());
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function sundayWeekNumber(date) {
  const sunday = addLocalDays(date, -localWeekday(date));
  return Math.floor(Date.parse(`${sunday}T00:00:00Z`) / (7 * DAY_MS));
}

function firstValidLocalMinute(date, time, timezone) {
  const [hour, minute] = time.split(':').map(Number);
  const initial = hour * 60 + minute;
  for (let offset = 0; offset <= 180; offset++) {
    const total = initial + offset;
    const localDate = addLocalDays(date, Math.floor(total / 1440));
    const localMinute = total % 1440;
    const localTime = `${String(Math.floor(localMinute / 60)).padStart(2, '0')}:${String(localMinute % 60).padStart(2, '0')}`;
    try {
      return zonedDateTimeToEpoch(localDate, localTime, timezone);
    } catch (error) {
      if (!(error instanceof RangeError) || !error.message.includes('does not exist')) throw error;
    }
  }
  throw new RangeError('No valid local quiet-hours end time was found');
}

function occursOnDate(date, anchorDate, recurrence) {
  if (date < anchorDate || (recurrence.ends_at && date > recurrence.ends_at)) return false;
  const interval = recurrence.interval || 1;
  if (recurrence.frequency === 'daily') {
    const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchorDate}T00:00:00Z`)) / DAY_MS;
    return days % interval === 0;
  }
  if (recurrence.frequency === 'weekly') {
    const weekdays = recurrence.weekdays?.length ? recurrence.weekdays : [localWeekday(anchorDate)];
    return weekdays.includes(localWeekday(date)) &&
      (sundayWeekNumber(date) - sundayWeekNumber(anchorDate)) % interval === 0;
  }
  if (recurrence.frequency === 'monthly') {
    const [anchorYear, anchorMonth] = anchorDate.split('-').map(Number);
    const [year, month] = date.split('-').map(Number);
    const monthDifference = (year - anchorYear) * 12 + month - anchorMonth;
    return monthDifference >= 0 && monthDifference % interval === 0 &&
      date === addMonths(anchorDate, monthDifference, Number(anchorDate.slice(-2)));
  }
  return date === anchorDate;
}

export function expandUserReminderOccurrences(reminder, timezone, fromDate, toDate) {
  const anchorEpoch = sqlUtcToEpoch(reminder.scheduled_at);
  const anchor = epochToZonedParts(anchorEpoch, timezone);
  const recurrence = parseJson(reminder.recurrence, null);
  if (!recurrence) {
    return anchor.date >= fromDate && anchor.date <= toDate
      ? [{ scheduled_at: reminder.scheduled_at, occurrence_key: new Date(anchorEpoch).toISOString() }]
      : [];
  }

  const firstDate = fromDate > anchor.date ? fromDate : anchor.date;
  const occurrences = [];
  for (let date = firstDate; date <= toDate; date = addLocalDays(date, 1)) {
    if (!occursOnDate(date, anchor.date, recurrence)) continue;
    let epoch;
    try {
      epoch = zonedDateTimeToEpoch(date, anchor.time, timezone);
    } catch (error) {
      if (error instanceof RangeError && error.message.includes('does not exist')) continue;
      throw error;
    }
    occurrences.push({
      scheduled_at: new Date(epoch).toISOString().slice(0, 19).replace('T', ' '),
      occurrence_key: new Date(epoch).toISOString(),
    });
  }
  return occurrences;
}

export function categoryEnabled(preferences, category) {
  const categories = parseJson(preferences?.notification_categories, null);
  return categories?.[category] !== false;
}

export function quietHoursEndEpoch(now, timezone, start, end) {
  if (!start || !end || start === end) return null;
  const parts = epochToZonedParts(now, timezone);
  const currentMinute = Number(parts.time.slice(0, 2)) * 60 + Number(parts.time.slice(3, 5));
  const startMinute = Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));
  const endMinute = Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5));
  const active = startMinute < endMinute
    ? currentMinute >= startMinute && currentMinute < endMinute
    : currentMinute >= startMinute || currentMinute < endMinute;
  if (!active) return null;
  const endDate = startMinute > endMinute && currentMinute >= startMinute
    ? addLocalDays(parts.date, 1)
    : parts.date;
  return firstValidLocalMinute(endDate, end, timezone);
}

