export function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function shiftCalendarDate(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekdayOf(value) {
  return new Date(`${value}T00:00:00Z`).getUTCDay();
}

export function dateInTimeZone(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function dateTimeInTimeZone(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

export function localToday(timeZone) {
  return dateInTimeZone(new Date(), timeZone);
}

export function calendarDays(date, view) {
  if (view === 'day') return [date];
  if (view === 'agenda') return Array.from({ length: 14 }, (_, index) => shiftCalendarDate(date, index));
  const sunday = shiftCalendarDate(date, -weekdayOf(date));
  if (view === 'week') return Array.from({ length: 7 }, (_, index) => shiftCalendarDate(sunday, index));

  const firstDay = `${date.slice(0, 7)}-01`;
  const monthEnd = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
  const firstCell = shiftCalendarDate(firstDay, -weekdayOf(firstDay));
  const lastDay = `${date.slice(0, 7)}-${String(monthEnd).padStart(2, '0')}`;
  const lastCell = shiftCalendarDate(lastDay, 6 - weekdayOf(lastDay));
  const count = (Date.parse(`${lastCell}T00:00:00Z`) - Date.parse(`${firstCell}T00:00:00Z`)) / 86400000 + 1;
  return Array.from({ length: count }, (_, index) => shiftCalendarDate(firstCell, index));
}
