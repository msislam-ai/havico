function preferences() {
  if (typeof document === 'undefined') return {};
  return document.documentElement.dataset;
}

function toDate(value) {
  if (value instanceof Date) return value;
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return new Date(`${text}T12:00:00.000Z`);
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(text) ? text : `${text.replace(' ', 'T')}Z`);
}

export function applyDisplayFormats(settings = {}) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.dateFormat = settings.date_format || 'locale';
  document.documentElement.dataset.timeFormat = settings.time_format || '12h';
}

export function formatDate(value, { timeZone = 'UTC', dateStyle = 'medium', dateFormat } = {}) {
  if (!value) return '';
  const date = toDate(value);
  const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const displayTimeZone = dateOnly ? 'UTC' : timeZone;
  const format = dateFormat || preferences().dateFormat || 'locale';
  if (format === 'locale') return new Intl.DateTimeFormat(undefined, { dateStyle, timeZone: displayTimeZone }).format(date);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: displayTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  if (format === 'ymd') return `${fields.year}-${fields.month}-${fields.day}`;
  if (format === 'dmy') return `${fields.day}/${fields.month}/${fields.year}`;
  return `${fields.month}/${fields.day}/${fields.year}`;
}

export function formatTime(value, { timeZone = 'UTC', timeFormat } = {}) {
  if (!value) return '';
  const format = timeFormat || preferences().timeFormat || '12h';
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: format === '24h' ? 'h23' : 'h12',
  }).format(toDate(value));
}

export function formatDateTime(value, { timeZone = 'UTC', dateStyle = 'medium' } = {}) {
  if (!value) return '';
  return `${formatDate(value, { timeZone, dateStyle })} ${formatTime(value, { timeZone })}`;
}
