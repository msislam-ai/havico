function parseDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date ? null : parsed;
}

export function isValidDate(date) {
  return typeof date === 'string' && parseDate(date) !== null;
}

export function addLocalDays(date, amount) {
  const parsed = parseDate(date);
  if (!parsed) throw new RangeError('Invalid calendar date');
  parsed.setUTCDate(parsed.getUTCDate() + amount);
  return parsed.toISOString().slice(0, 10);
}

export function localWeekday(date) {
  const parsed = parseDate(date);
  if (!parsed) throw new RangeError('Invalid calendar date');
  return parsed.getUTCDay();
}

export function weekdayMask(date) {
  return 1 << localWeekday(date);
}

function localParts(epoch, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epoch));
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

export function localDateInZone(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

function localPartsEpoch(parts) {
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
}

export function zonedDateTimeToEpoch(date, time, timeZone) {
  if (!isValidDate(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) {
    throw new RangeError('Invalid local date or time');
  }
  const normalizedTime = time.length === 5 ? `${time}:00` : time;
  const target = Date.parse(`${date}T${normalizedTime}.000Z`);
  let candidate = target;
  for (let attempt = 0; attempt < 6; attempt++) {
    const actual = localPartsEpoch(localParts(candidate, timeZone));
    const difference = target - actual;
    if (difference === 0) return candidate;
    candidate += difference;
  }
  throw new RangeError('This local time does not exist in the selected timezone');
}

export function zonedDateTimeToSqlUtc(date, time, timeZone) {
  return new Date(zonedDateTimeToEpoch(date, time, timeZone)).toISOString().slice(0, 19).replace('T', ' ');
}

export function sqlUtcToEpoch(value) {
  if (value instanceof Date) return value.getTime();
  const text = String(value);
  const hasZone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(text);
  const epoch = Date.parse(hasZone ? text : `${text.replace(' ', 'T')}Z`);
  if (Number.isNaN(epoch)) throw new RangeError('Invalid UTC datetime');
  return epoch;
}

export function epochToZonedParts(epoch, timeZone) {
  const parts = localParts(epoch, timeZone);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

function firstInstantOfLocalDate(date, timeZone) {
  const target = Date.parse(`${date}T00:00:00.000Z`);
  let low = target - 36 * 60 * 60 * 1000;
  let high = target + 36 * 60 * 60 * 1000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (epochToZonedParts(middle, timeZone).date >= date) high = middle;
    else low = middle;
  }
  return high;
}

export function localDateRangeUtc(from, to, timeZone) {
  if (!isValidDate(from) || !isValidDate(to) || from > to) throw new RangeError('Invalid calendar date range');
  return {
    start: utcDateTime(firstInstantOfLocalDate(from, timeZone)),
    end: utcDateTime(firstInstantOfLocalDate(addLocalDays(to, 1), timeZone)),
  };
}

function monthIndex(date) {
  const parsed = parseDate(date);
  return parsed.getUTCFullYear() * 12 + parsed.getUTCMonth();
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dateAtMonth(anchor, targetMonthIndex) {
  const anchorDate = parseDate(anchor);
  const year = Math.floor(targetMonthIndex / 12);
  const month = targetMonthIndex % 12;
  const day = Math.min(anchorDate.getUTCDate(), daysInMonth(year, month + 1));
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function sundayWeekNumber(date) {
  const sunday = addLocalDays(date, -localWeekday(date));
  return Math.floor(Date.parse(`${sunday}T00:00:00Z`) / (7 * 86400000));
}

export function isEventOccurrence(event, anchorDate, date) {
  if (date < anchorDate || (event.recurrence_until && date > event.recurrence_until)) return false;
  const interval = Math.max(1, Number(event.recurrence_interval || 1));
  const recurrence = event.recurrence || 'none';
  if (recurrence === 'none') return date === anchorDate;
  if (recurrence === 'daily') {
    const difference = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchorDate}T00:00:00Z`)) / 86400000;
    return difference % interval === 0;
  }
  if (recurrence === 'weekly') {
    const mask = Number(event.recurrence_days_of_week || weekdayMask(anchorDate));
    if ((mask & weekdayMask(date)) === 0) return false;
    return (sundayWeekNumber(date) - sundayWeekNumber(anchorDate)) % interval === 0;
  }
  if (recurrence === 'monthly') return (monthIndex(date) - monthIndex(anchorDate)) % interval === 0 && date === dateAtMonth(anchorDate, monthIndex(date));
  if (recurrence === 'yearly') {
    const anchor = parseDate(anchorDate);
    const value = parseDate(date);
    const yearDifference = value.getUTCFullYear() - anchor.getUTCFullYear();
    const expectedDay = Math.min(anchor.getUTCDate(), daysInMonth(value.getUTCFullYear(), anchor.getUTCMonth() + 1));
    return yearDifference % interval === 0
      && value.getUTCMonth() === anchor.getUTCMonth()
      && value.getUTCDate() === expectedDay;
  }
  return false;
}

function overrideData(value) {
  if (!value) return {};
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function overrideField(data, key, fallback) {
  return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
}

function recurringTime(date, time, timeZone) {
  try {
    return zonedDateTimeToSqlUtc(date, time, timeZone);
  } catch (err) {
    if (err instanceof RangeError && err.message.includes('does not exist')) return null;
    throw err;
  }
}

export function expandEventOccurrences(event, from, to, timeZone, overrides = []) {
  const anchor = epochToZonedParts(sqlUtcToEpoch(event.starts_at), timeZone);
  const originalEnd = event.ends_at ? epochToZonedParts(sqlUtcToEpoch(event.ends_at), timeZone) : null;
  const endDayOffset = originalEnd
    ? Math.max(0, Math.round((Date.parse(`${originalEnd.date}T00:00:00Z`) - Date.parse(`${anchor.date}T00:00:00Z`)) / 86400000))
    : 0;
  const overrideByDate = new Map(overrides.map((item) => [item.occurrence_date, item]));
  const start = from > anchor.date ? from : anchor.date;
  const rows = [];

  const addOccurrence = (date, override) => {
    if (override?.status === 'cancelled') return;
    const data = overrideData(override?.override_data);
    const effectiveStart = data.starts_at || recurringTime(date, anchor.time, timeZone);
    if (!effectiveStart) return;
    const effectiveStartEpoch = sqlUtcToEpoch(effectiveStart);
    let effectiveEnd = data.ends_at || null;
    if (!effectiveEnd && originalEnd) {
      effectiveEnd = recurringTime(addLocalDays(date, endDayOffset), originalEnd.time, timeZone);
    }
    if (!effectiveEnd && Boolean(data.all_day ?? event.all_day)) {
      effectiveEnd = recurringTime(addLocalDays(date, 1), '00:00', timeZone);
    }
    if (!effectiveEnd && originalEnd) return;
    if (!effectiveEnd) effectiveEnd = new Date(effectiveStartEpoch + 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    const startDate = epochToZonedParts(effectiveStartEpoch, timeZone).date;
    const endEpoch = sqlUtcToEpoch(effectiveEnd);
    const endDate = epochToZonedParts(endEpoch, timeZone).date;
    if (endDate < from || startDate > to) return;

    rows.push({
      id: `event:${event.id}:${date}`,
      kind: 'event',
      source_id: String(event.id),
      occurrence_date: date,
      title: overrideField(data, 'title', event.title),
      description: overrideField(data, 'description', event.description),
      category: overrideField(data, 'category', event.category),
      location: overrideField(data, 'location', event.location),
      color: overrideField(data, 'color', event.color),
      starts_at: effectiveStart,
      ends_at: effectiveEnd,
      all_day: Boolean(overrideField(data, 'all_day', event.all_day)),
      recurrence: event.recurrence,
      recurrence_interval: Number(event.recurrence_interval || 1),
      recurrence_days: Array.from({ length: 7 }, (_, day) => day)
        .filter((day) => Number(event.recurrence_days_of_week || 0) & (1 << day)),
      reminder_minutes: overrideField(data, 'remind_before_min', event.remind_before_min),
      status: 'scheduled',
      read_only: false,
    });
  };

  for (let date = start; date <= to; date = addLocalDays(date, 1)) {
    if (!isEventOccurrence(event, anchor.date, date)) continue;
    addOccurrence(date, overrideByDate.get(date));
  }
  for (const override of overrides) {
    if (
      override.status === 'overridden'
      && (override.occurrence_date < from || override.occurrence_date > to)
      && isEventOccurrence(event, anchor.date, override.occurrence_date)
    ) {
      addOccurrence(override.occurrence_date, override);
    }
  }
  return rows;
}

function routineOccurs(schedule, anchorDate, date) {
  const recurrence = schedule.recurrence_unit || (schedule.date ? 'none' : schedule.days_of_week ? 'weekly' : 'none');
  if (recurrence === 'none') return date === schedule.date;
  if (date < anchorDate || (schedule.active_until && date > schedule.active_until)) return false;
  const interval = Math.max(1, Number(schedule.recurrence_interval || 1));
  if (recurrence === 'daily') {
    const difference = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchorDate}T00:00:00Z`)) / 86400000;
    return difference % interval === 0;
  }
  if (recurrence === 'weekly') {
    const mask = Number(schedule.days_of_week || weekdayMask(anchorDate));
    return (mask & weekdayMask(date)) !== 0 && (sundayWeekNumber(date) - sundayWeekNumber(anchorDate)) % interval === 0;
  }
  if (recurrence === 'monthly') return (monthIndex(date) - monthIndex(anchorDate)) % interval === 0 && date === dateAtMonth(anchorDate, monthIndex(date));
  return false;
}

export function expandScheduleOccurrences(schedule, from, to, timeZone, completionRows = []) {
  const anchorDate = schedule.active_from || schedule.date || epochToZonedParts(sqlUtcToEpoch(schedule.created_at), timeZone).date;
  const completionByDate = new Map(completionRows.map((row) => [row.occurrence_date, row.status]));
  const rows = [];
  const start = from > anchorDate ? from : anchorDate;
  for (let date = start; date <= to; date = addLocalDays(date, 1)) {
    if (!routineOccurs(schedule, anchorDate, date)) continue;
    const status = completionByDate.get(date) || 'scheduled';
    const startSql = recurringTime(date, schedule.start_time, timeZone);
    if (!startSql) continue;
    const startEpoch = sqlUtcToEpoch(startSql);
    const endDate = schedule.end_time <= schedule.start_time ? addLocalDays(date, 1) : date;
    const endSql = recurringTime(endDate, schedule.end_time, timeZone);
    if (!endSql) continue;
    const endEpoch = sqlUtcToEpoch(endSql);
    rows.push({
      id: `schedule:${schedule.id}:${date}`,
      kind: 'routine',
      source_id: String(schedule.id),
      task_id: schedule.task_id == null ? null : String(schedule.task_id),
      occurrence_date: date,
      title: schedule.title,
      description: schedule.notes,
      category: schedule.category,
      location: null,
      color: schedule.color || null,
      starts_at: new Date(startEpoch).toISOString().slice(0, 19).replace('T', ' '),
      ends_at: new Date(endEpoch).toISOString().slice(0, 19).replace('T', ' '),
      all_day: false,
      recurrence: schedule.recurrence_unit || 'weekly',
      reminder_minutes: schedule.remind_before_min,
      status,
      completed: status === 'completed',
      read_only: false,
    });
  }
  return rows;
}

export function findOverlaps(candidateRows, existingRows, excludeId = null) {
  const existing = existingRows.filter((item) => item.id !== excludeId && item.status !== 'cancelled' && item.status !== 'skipped');
  const conflicts = [];
  for (const candidate of candidateRows) {
    const start = sqlUtcToEpoch(candidate.starts_at);
    const end = sqlUtcToEpoch(candidate.ends_at);
    for (const item of existing) {
      const otherStart = sqlUtcToEpoch(item.starts_at);
      const otherEnd = sqlUtcToEpoch(item.ends_at);
      if (start < otherEnd && end > otherStart) {
        conflicts.push({
          occurrence_id: candidate.id,
          with_id: item.id,
          title: item.title,
          starts_at: item.starts_at,
          ends_at: item.ends_at,
        });
      }
    }
  }
  return conflicts;
}

export function utcDateTime(epoch) {
  return new Date(epoch).toISOString().slice(0, 19).replace('T', ' ');
}
