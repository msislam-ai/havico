function localDate(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

function firstInstantOfLocalDate(date, timeZone) {
  const target = Date.parse(`${date}T00:00:00.000Z`);
  let low = target - 36 * 60 * 60 * 1000;
  let high = target + 36 * 60 * 60 * 1000;

  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDate(new Date(middle), timeZone) >= date) high = middle;
    else low = middle;
  }
  return high;
}

function nextLocalDate(date) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function sqlUtcDateTime(epoch) {
  return new Date(epoch).toISOString().slice(0, 19).replace('T', ' ');
}

export function localDayUtcBounds(timeZone, now = new Date()) {
  const date = localDate(now, timeZone);
  return localDateUtcBounds(date, timeZone);
}

export function localDateUtcBounds(date, timeZone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date) {
    throw new RangeError('Invalid local date');
  }
  return {
    date,
    start: sqlUtcDateTime(firstInstantOfLocalDate(date, timeZone)),
    end: sqlUtcDateTime(firstInstantOfLocalDate(nextLocalDate(date), timeZone)),
  };
}

export function elapsedSeconds(session, now = Date.now()) {
  if (session.elapsed_seconds !== undefined) return Number(session.elapsed_seconds);
  const { started_at, paused_at, paused_seconds = 0, status } = session;
  const start = new Date(`${started_at.replace(' ', 'T')}Z`).getTime();
  const end = status === 'paused' && paused_at
    ? new Date(`${paused_at.replace(' ', 'T')}Z`).getTime()
    : now;
  return Math.max(0, Math.floor((end - start) / 1000) - Number(paused_seconds));
}

export function remainingSeconds(session, now = Date.now()) {
  if (!session) return 0;
  const elapsed = elapsedSeconds(session, now);
  return Math.max(0, Number(session.planned_seconds) - elapsed);
}

export function toIsoUtc(value) {
  if (!value) return null;
  return new Date(`${value.replace(' ', 'T')}Z`).toISOString();
}
