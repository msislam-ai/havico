import {
  addLocalDays,
  epochToZonedParts,
  localDateInZone,
  localDateRangeUtc,
  sqlUtcToEpoch,
  zonedDateTimeToEpoch,
} from './scheduler.js';

const QUARTER_HOUR_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const PRIORITY_WEIGHT = { urgent: 40, high: 28, medium: 16, low: 6 };
const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 };
const STATUS_WEIGHT = { in_progress: 12, in_review: 8, pending: 0, todo: 0 };

function roundUpToQuarterHour(epoch) {
  return Math.ceil(epoch / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
}

function dayDiff(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00.000Z`);
  const to = Date.parse(`${toDate}T00:00:00.000Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / DAY_MS);
}

function resolveWindowBounds(date, timeZone, windowStart, windowEnd) {
  const dayBounds = localDateRangeUtc(date, date, timeZone);
  const dayStart = sqlUtcToEpoch(dayBounds.start);
  const dayEnd = sqlUtcToEpoch(dayBounds.end);

  let start = dayStart;
  let end = dayEnd;

  if (windowStart && /^\d{2}:\d{2}$/.test(windowStart)) {
    try {
      start = Math.max(dayStart, zonedDateTimeToEpoch(date, windowStart, timeZone));
    } catch {
      start = dayStart;
    }
  }
  if (windowEnd && /^\d{2}:\d{2}$/.test(windowEnd) && windowEnd !== '24:00' && windowEnd !== '00:00') {
    try {
      end = Math.min(dayEnd, zonedDateTimeToEpoch(date, windowEnd, timeZone));
    } catch {
      end = dayEnd;
    }
  }

  if (end <= start) return { dayStart, dayEnd, windowStartEpoch: dayStart, windowEndEpoch: dayEnd };
  return { dayStart, dayEnd, windowStartEpoch: start, windowEndEpoch: end };
}

/**
 * Computes non-overlapping open time slots for `date`, respecting scheduled events,
 * routines, exams, and optional waking/working hours (`options.windowStart`, `options.windowEnd`).
 */
export function getAvailableSlots(date, timeZone, items, now = Date.now(), options = {}) {
  const { windowStartEpoch, windowEndEpoch } = resolveWindowBounds(
    date,
    timeZone,
    options.windowStart,
    options.windowEnd
  );
  const start = localDateInZone(new Date(now), timeZone) === date
    ? Math.max(windowStartEpoch, roundUpToQuarterHour(now))
    : windowStartEpoch;

  if (start >= windowEndEpoch) return [];

  const blocked = items
    .filter((item) => ['event', 'routine', 'exam'].includes(item.kind) && item.status !== 'cancelled' && item.status !== 'skipped')
    .map((item) => [Math.max(start, Date.parse(item.starts_at)), Math.min(windowEndEpoch, Date.parse(item.ends_at))])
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
  if (cursor < windowEndEpoch) gaps.push([cursor, windowEndEpoch]);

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

/**
 * Scores a task for intelligent daily planning using overdue status, deadline proximity,
 * user-defined priority, active status, and linked project importance.
 * Returns { score, overdue, days_overdue, due_in_days, reasons, reason }.
 */
export function scoreTaskForPlan(task, planDate) {
  const status = task.status === 'todo' ? 'pending' : task.status;
  if (status === 'completed') {
    return { score: -1000, overdue: false, days_overdue: 0, due_in_days: null, reasons: [], reason: 'Completed' };
  }

  let score = (PRIORITY_WEIGHT[task.priority] ?? 10) + (STATUS_WEIGHT[status] ?? 0);
  const reasons = [];
  let overdue = false;
  let daysOverdue = 0;
  let dueInDays = null;

  if (task.due_date) {
    dueInDays = dayDiff(planDate, task.due_date);
    if (dueInDays < 0) {
      overdue = true;
      daysOverdue = Math.abs(dueInDays);
      // Overdue tasks get strong priority, scaled moderately so urgent today still competes fairly.
      score += 48 + Math.min(20, daysOverdue * 3);
      reasons.push(daysOverdue === 1 ? 'Overdue by 1 day' : `Overdue by ${daysOverdue} days`);
    } else if (dueInDays === 0) {
      score += 36;
      reasons.push('Due today');
    } else if (dueInDays === 1) {
      score += 22;
      reasons.push('Due tomorrow');
    } else if (dueInDays <= 3) {
      score += 14;
      reasons.push(`Due in ${dueInDays} days`);
    } else if (dueInDays <= 7) {
      score += 6;
      reasons.push(`Due in ${dueInDays} days`);
    }
  }

  if (task.priority === 'urgent') reasons.push('Urgent priority');
  else if (task.priority === 'high') reasons.push('High priority');

  if (status === 'in_progress') reasons.push('In progress');
  else if (status === 'in_review') reasons.push('Ready to wrap up');

  if (task.project_status === 'active' && (task.project_priority === 'urgent' || task.project_priority === 'high')) {
    score += task.project_priority === 'urgent' ? 10 : 6;
    reasons.push(task.project_name ? `Important project: ${task.project_name}` : 'Important active project');
  }

  if (reasons.length === 0) {
    if (!task.due_date) reasons.push('Fits your open time');
    else reasons.push('Good candidate to move forward');
  }

  return {
    score,
    overdue,
    days_overdue: daysOverdue,
    due_in_days: dueInDays,
    reasons,
    reason: reasons.slice(0, 3).join(' · '),
  };
}

/**
 * Generates non-overlapping, break-aware task suggestions bounded by the user's comfortable
 * daily workload cap. Never packs past the available slots or silently drops urgent tasks
 * (overflow tasks are returned separately when `options.includeMeta` is true).
 */
export function suggestTasks(tasks, availableSlots, defaultDurationMin, timeZone, options = {}) {
  const planDate = options.planDate || null;
  const breakMin = Math.max(0, Math.min(30, Number(options.breakMin ?? 0)));
  const maxDailyMin = Number.isFinite(options.maxDailyMin) ? Math.max(0, Number(options.maxDailyMin)) : Infinity;
  const maxSuggestions = Number.isFinite(options.maxSuggestions) ? Math.max(1, Number(options.maxSuggestions)) : 10;

  const scored = [...tasks]
    .filter((task) => task.status !== 'completed')
    .map((task) => ({
      task,
      meta: planDate
        ? scoreTaskForPlan(task, planDate)
        : {
            score: 0,
            overdue: false,
            days_overdue: 0,
            due_in_days: null,
            reasons: [],
            reason: task.priority === 'urgent' ? 'Urgent priority' : task.due_date ? `Due ${task.due_date}` : 'Fits your open time',
          },
    }));

  scored.sort((a, b) => {
    if (planDate) {
      if (b.meta.score !== a.meta.score) return b.meta.score - a.meta.score;
      const aDue = a.task.due_date || '9999-12-31';
      const bDue = b.task.due_date || '9999-12-31';
      if (aDue !== bDue) return aDue.localeCompare(bDue);
      const pDiff = (PRIORITY_ORDER[a.task.priority] ?? 9) - (PRIORITY_ORDER[b.task.priority] ?? 9);
      if (pDiff !== 0) return pDiff;
      const aDur = Number(a.task.estimated_min || defaultDurationMin);
      const bDur = Number(b.task.estimated_min || defaultDurationMin);
      if (aDur !== bDur) return aDur - bDur;
      return Number(a.task.id) - Number(b.task.id);
    }
    return (a.task.due_date || '9999-12-31').localeCompare(b.task.due_date || '9999-12-31')
      || (PRIORITY_ORDER[a.task.priority] ?? 9) - (PRIORITY_ORDER[b.task.priority] ?? 9)
      || Number(a.task.id) - Number(b.task.id);
  });

  const slots = availableSlots.map((slot) => ({ ...slot, cursor: slot.start_epoch }));
  const suggestions = [];
  const overflow = [];
  let plannedMinutes = 0;

  for (const { task, meta } of scored) {
    const durationMin = Math.max(5, Number(task.estimated_min || defaultDurationMin));
    const durationMs = durationMin * 60000;

    if (suggestions.length >= maxSuggestions) {
      overflow.push({
        task_id: String(task.id),
        title: task.title,
        priority: task.priority,
        status: task.status === 'todo' ? 'pending' : task.status,
        due_date: task.due_date,
        duration_min: durationMin,
        score: meta.score,
        overdue: meta.overdue,
        days_overdue: meta.days_overdue,
        reason: meta.reason,
        defer_reason: 'Daily suggestion limit reached — keep today realistic',
      });
      continue;
    }

    // Keep the day realistic: avoid exceeding maxDailyMin unless no task has been planned yet.
    if (plannedMinutes > 0 && plannedMinutes + durationMin > maxDailyMin) {
      overflow.push({
        task_id: String(task.id),
        title: task.title,
        priority: task.priority,
        status: task.status === 'todo' ? 'pending' : task.status,
        due_date: task.due_date,
        duration_min: durationMin,
        score: meta.score,
        overdue: meta.overdue,
        days_overdue: meta.days_overdue,
        reason: meta.reason,
        defer_reason: 'Deferred to avoid overloading your day',
      });
      continue;
    }

    const slot = slots.find((candidate) => candidate.end_epoch - candidate.cursor >= durationMs);
    if (!slot) {
      overflow.push({
        task_id: String(task.id),
        title: task.title,
        priority: task.priority,
        status: task.status === 'todo' ? 'pending' : task.status,
        due_date: task.due_date,
        duration_min: durationMin,
        score: meta.score,
        overdue: meta.overdue,
        days_overdue: meta.days_overdue,
        reason: meta.reason,
        defer_reason: `No open ${durationMin}-min slot left today`,
      });
      continue;
    }

    const startEpoch = slot.cursor;
    const endEpoch = startEpoch + durationMs;
    const remainingAfter = Math.floor((slot.end_epoch - endEpoch) / 60000);
    const actualBreakAfter = breakMin > 0 && remainingAfter >= breakMin ? breakMin : 0;

    suggestions.push({
      task_id: String(task.id),
      title: task.title,
      priority: task.priority,
      status: task.status === 'todo' ? 'pending' : task.status,
      due_date: task.due_date,
      project_id: task.project_id == null ? null : String(task.project_id),
      project_name: task.project_name || null,
      duration_min: durationMin,
      duration_source: task.estimated_min ? 'task_estimate' : 'focus_session_default',
      start_time: epochToZonedParts(startEpoch, timeZone).time.slice(0, 5),
      end_time: epochToZonedParts(endEpoch, timeZone).time.slice(0, 5),
      break_after_min: actualBreakAfter,
      score: meta.score,
      overdue: meta.overdue,
      days_overdue: meta.days_overdue,
      reason: meta.reason,
    });
    plannedMinutes += durationMin;
    slot.cursor = endEpoch + actualBreakAfter * 60000;
  }

  if (options.includeMeta) {
    return { suggestions, overflow, plannedMinutes };
  }
  return suggestions;
}

/**
 * Computes plain-English daily workload summary so the UI can warn gently when overloaded.
 */
export function computeWorkloadSummary({
  availableSlots = [],
  fixedItems = [],
  scheduledTaskMinutes = 0,
  suggestedMinutes = 0,
  maxDailyMin = 360,
  overflowCount = 0,
}) {
  const fixedMinutes = fixedItems.reduce((sum, item) => {
    if (item.all_day) return sum;
    const start = Date.parse(item.starts_at);
    const end = Date.parse(item.ends_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return sum;
    return sum + Math.round((end - start) / 60000);
  }, 0);

  const openMinutes = availableSlots.reduce((sum, slot) => sum + Number(slot.duration_min || 0), 0);
  const totalTaskLoad = Math.max(0, Number(scheduledTaskMinutes) + Number(suggestedMinutes));
  const safeCap = Math.max(60, Number(maxDailyMin) || 360);
  const utilizationPercent = Math.min(100, Math.round((totalTaskLoad / safeCap) * 100));
  const isOverloaded = scheduledTaskMinutes > safeCap || (openMinutes < 30 && overflowCount > 0);

  return {
    fixed_minutes: fixedMinutes,
    scheduled_task_minutes: Number(scheduledTaskMinutes) || 0,
    suggested_minutes: Number(suggestedMinutes) || 0,
    total_task_minutes: totalTaskLoad,
    open_minutes: openMinutes,
    max_daily_min: safeCap,
    remaining_capacity_min: Math.max(0, safeCap - Number(scheduledTaskMinutes || 0)),
    utilization_percent: utilizationPercent,
    is_overloaded: isOverloaded,
    overflow_count: Number(overflowCount) || 0,
  };
}

/**
 * Selects the single clearest "Start here" recommendation from suggestions and at-risk habits.
 */
export function selectTopFocus(suggestions = [], habitsToday = []) {
  const topTask = suggestions[0] || null;
  const urgentHabit = habitsToday.find((h) => !h.completed && (h.missed_last_scheduled || h.missed_yesterday));

  if (topTask && (topTask.overdue || topTask.priority === 'urgent' || topTask.score >= 55)) {
    return {
      kind: 'task',
      id: topTask.task_id,
      title: topTask.title,
      priority: topTask.priority,
      start_time: topTask.start_time,
      end_time: topTask.end_time,
      duration_min: topTask.duration_min,
      reason: topTask.reason,
      action_label: 'Schedule now',
    };
  }
  if (urgentHabit) {
    return {
      kind: 'habit',
      id: urgentHabit.id,
      title: urgentHabit.name,
      priority: 'high',
      start_time: null,
      end_time: null,
      duration_min: null,
      reason: urgentHabit.reason,
      action_label: 'Complete habit',
    };
  }
  if (topTask) {
    return {
      kind: 'task',
      id: topTask.task_id,
      title: topTask.title,
      priority: topTask.priority,
      start_time: topTask.start_time,
      end_time: topTask.end_time,
      duration_min: topTask.duration_min,
      reason: topTask.reason,
      action_label: 'Schedule now',
    };
  }
  const nextHabit = habitsToday.find((h) => !h.completed);
  if (nextHabit) {
    return {
      kind: 'habit',
      id: nextHabit.id,
      title: nextHabit.name,
      priority: 'medium',
      start_time: null,
      end_time: null,
      duration_min: null,
      reason: nextHabit.reason,
      action_label: 'Complete habit',
    };
  }
  return null;
}

export function buildTomorrowDate(date) {
  return addLocalDays(date, 1);
}
