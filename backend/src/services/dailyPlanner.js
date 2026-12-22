import {
  epochToZonedParts,
  localDateInZone,
  localDateRangeUtc,
  sqlUtcToEpoch,
} from './scheduler.js';

const QUARTER_HOUR_MS = 15 * 60 * 1000;
const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 };

function roundUpToQuarterHour(epoch) {
  return Math.ceil(epoch / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
}

export function getAvailableSlots(date, timeZone, items, now = Date.now()) {
  const bounds = localDateRangeUtc(date, date, timeZone);
  const dayStart = sqlUtcToEpoch(bounds.start);
  const dayEnd = sqlUtcToEpoch(bounds.end);
  const start = localDateInZone(new Date(now), timeZone) === date
    ? Math.max(dayStart, roundUpToQuarterHour(now))
    : dayStart;
  const blocked = items
    .filter((item) => ['event', 'routine', 'exam'].includes(item.kind) && item.status !== 'cancelled' && item.status !== 'skipped')
    .map((item) => [Math.max(start, Date.parse(item.starts_at)), Math.min(dayEnd, Date.parse(item.ends_at))])
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .sort((a, b) => a[0] - b[0]);

  const merged = [];
  for (const [from, to] of blocked) {
    const previous = merged.at(-1);
    if (previous && from <= previous[1]) previous[1] = Math.max(previous[1], to);
    else merged.push([from, to]);
  }

  const gaps = [];
  let cursor = start;
  for (const [from, to] of merged) {
    if (from > cursor) gaps.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (cursor < dayEnd) gaps.push([cursor, dayEnd]);

  return gaps
    .filter(([from, to]) => to - from >= 5 * 60 * 1000)
    .map(([from, to]) => ({
      start_time: epochToZonedParts(from, timeZone).time.slice(0, 5),
      end_time: epochToZonedParts(to, timeZone).time.slice(0, 5),
      duration_min: Math.floor((to - from) / 60000),
      start_epoch: from,
      end_epoch: to,
    }));
}

export function suggestTasks(tasks, availableSlots, defaultDurationMin, timeZone) {
  const ordered = [...tasks]
    .filter((task) => task.status !== 'completed')
    .sort((a, b) =>
      (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31')
      || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
      || String(a.id).localeCompare(String(b.id))
    );
  const slots = availableSlots.map((slot) => ({ ...slot, cursor: slot.start_epoch }));
  const suggestions = [];

  for (const task of ordered) {
    const durationMin = Number(task.estimated_min || defaultDurationMin);
    const durationMs = durationMin * 60000;
    const slot = slots.find((candidate) => candidate.end_epoch - candidate.cursor >= durationMs);
    if (!slot) continue;
    const startEpoch = slot.cursor;
    const endEpoch = startEpoch + durationMs;
    suggestions.push({
      task_id: String(task.id),
      title: task.title,
      priority: task.priority,
      due_date: task.due_date,
      duration_min: durationMin,
      duration_source: task.estimated_min ? 'task_estimate' : 'focus_session_default',
      start_time: epochToZonedParts(startEpoch, timeZone).time.slice(0, 5),
      end_time: epochToZonedParts(endEpoch, timeZone).time.slice(0, 5),
    });
    slot.cursor = endEpoch;
  }
  return suggestions;
}
