function parseDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date ? null : parsed;
}

export function isDateString(date) {
  return typeof date === 'string' && parseDate(date) !== null;
}

export function addDays(date, amount) {
  const parsed = parseDate(date);
  if (!parsed) throw new RangeError('Invalid date');
  parsed.setUTCDate(parsed.getUTCDate() + amount);
  return parsed.toISOString().slice(0, 10);
}

export function weekday(date) {
  const parsed = parseDate(date);
  if (!parsed) throw new RangeError('Invalid date');
  return parsed.getUTCDay();
}

export function weekStart(date, weekStartsOn) {
  if (!Number.isInteger(weekStartsOn) || weekStartsOn < 0 || weekStartsOn > 6) {
    throw new RangeError('Invalid week start');
  }
  const offset = (weekday(date) - weekStartsOn + 7) % 7;
  return addDays(date, -offset);
}

export function isHabitScheduled(habit, date) {
  if (habit.frequency === 'daily' || habit.frequency === 'weekly') return true;
  return habit.frequency === 'days' && (Number(habit.days_of_week) & (1 << weekday(date))) !== 0;
}

export function dayCountInMonth(month) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
}

function daysBetween(start, end) {
  return Math.round((parseDate(end) - parseDate(start)) / 86400000);
}

function weeklyCounts(logDates, weekStartsOn) {
  const counts = new Map();
  for (const date of logDates) {
    const start = weekStart(date, weekStartsOn);
    counts.set(start, (counts.get(start) || 0) + 1);
  }
  return counts;
}

export function calculateHabitStats(habit, logDates, today, weekStartsOn = 0) {
  const dates = [...new Set(logDates)].filter(isDateString).sort();
  const completed = new Set(dates);
  const createdDate = habit.created_local_date && isDateString(habit.created_local_date)
    ? habit.created_local_date
    : dates[0] || today;

  if (habit.frequency === 'weekly') {
    const target = Number(habit.weekly_target || 1);
    const counts = weeklyCounts(dates, weekStartsOn);
    const firstWeek = weekStart(createdDate, weekStartsOn);
    const currentWeek = weekStart(today, weekStartsOn);
    const currentWeekCount = counts.get(currentWeek) || 0;
    const currentWeekIsOpen = addDays(currentWeek, 7) > today;

    let currentStreak = 0;
    let cursor = currentWeekCount >= target || !currentWeekIsOpen
      ? currentWeek
      : addDays(currentWeek, -7);
    while (cursor >= firstWeek && (counts.get(cursor) || 0) >= target) {
      currentStreak++;
      cursor = addDays(cursor, -7);
    }

    let longestStreak = 0;
    let run = 0;
    for (let week = firstWeek; week <= currentWeek; week = addDays(week, 7)) {
      if ((counts.get(week) || 0) >= target) {
        run++;
        longestStreak = Math.max(longestStreak, run);
      } else {
        run = 0;
      }
    }
    const lastCountedWeek = currentWeekCount >= target ? currentWeek : addDays(currentWeek, -7);
    const totalWeeks = lastCountedWeek >= firstWeek
      ? Math.floor(daysBetween(firstWeek, lastCountedWeek) / 7) + 1
      : 0;
    const completedWeeks = [...counts.entries()]
      .filter(([week, count]) => week <= lastCountedWeek && count >= target)
      .length;
    return {
      current_streak: currentStreak,
      longest_streak: longestStreak,
      total_completed_days: dates.length,
      completion_rate: totalWeeks ? Math.round((completedWeeks / totalWeeks) * 100) : 0,
      weekly_target: target,
      current_week_completed: currentWeekCount,
      current_week_start: currentWeek,
    };
  }

  const isComplete = (date) => completed.has(date);
  let currentStreak = 0;
  let cursor = today;
  if (isHabitScheduled(habit, cursor) && !isComplete(cursor)) cursor = addDays(cursor, -1);
  while (cursor >= createdDate) {
    if (isHabitScheduled(habit, cursor)) {
      if (!isComplete(cursor)) break;
      currentStreak++;
    }
    cursor = addDays(cursor, -1);
  }

  let longestStreak = 0;
  let run = 0;
  let scheduledDays = 0;
  let completedScheduledDays = 0;
  for (let date = createdDate; date <= today; date = addDays(date, 1)) {
    if (!isHabitScheduled(habit, date)) continue;
    if (date === today && !isComplete(date)) continue;
    scheduledDays++;
    if (isComplete(date)) {
      completedScheduledDays++;
      run++;
      longestStreak = Math.max(longestStreak, run);
    } else {
      run = 0;
    }
  }

  return {
    current_streak: currentStreak,
    longest_streak: longestStreak,
    total_completed_days: dates.length,
    completion_rate: scheduledDays ? Math.round((completedScheduledDays / scheduledDays) * 100) : 0,
  };
}

export function calculateHabitMissedInfo(habit, logDates, today, weekStartsOn = 0) {
  const completed = new Set([...new Set(logDates)].filter(isDateString));
  const createdDate = habit.created_local_date && isDateString(habit.created_local_date)
    ? habit.created_local_date
    : today;

  if (habit.frequency === 'weekly') {
    const target = Number(habit.weekly_target || 1);
    const currentWeek = weekStart(today, weekStartsOn);
    const counts = weeklyCounts([...completed], weekStartsOn);
    const doneThisWeek = counts.get(currentWeek) || 0;
    const remaining = Math.max(0, target - doneThisWeek);
    const weekEnd = addDays(currentWeek, 6);
    const daysLeftInWeek = Math.max(0, daysBetween(today, weekEnd) + 1);
    const atRisk = remaining > 0 && (remaining >= daysLeftInWeek || daysLeftInWeek <= 2);
    return {
      missed_yesterday: false,
      missed_last_scheduled: false,
      missed_last_date: null,
      missed_count_7d: 0,
      at_risk: atRisk,
    };
  }

  const yesterday = addDays(today, -1);
  const missedYesterday = yesterday >= createdDate
    && isHabitScheduled(habit, yesterday)
    && !completed.has(yesterday);

  let missedLastScheduled = false;
  let missedLastDate = null;
  const searchFloor = createdDate > addDays(today, -14) ? createdDate : addDays(today, -14);
  for (let date = yesterday; date >= searchFloor; date = addDays(date, -1)) {
    if (!isHabitScheduled(habit, date)) continue;
    if (!completed.has(date)) {
      missedLastScheduled = true;
      missedLastDate = date;
    }
    break;
  }

  let missedCount7d = 0;
  const weekFloor = createdDate > addDays(today, -7) ? createdDate : addDays(today, -7);
  for (let date = weekFloor; date <= yesterday; date = addDays(date, 1)) {
    if (isHabitScheduled(habit, date) && !completed.has(date)) missedCount7d++;
  }

  return {
    missed_yesterday: missedYesterday,
    missed_last_scheduled: missedLastScheduled,
    missed_last_date: missedLastDate,
    missed_count_7d: missedCount7d,
    at_risk: missedLastScheduled || missedCount7d >= 2,
  };
}

export function rankTodayHabits(habits) {
  return [...habits].sort((a, b) => {
    const aDone = a.completed ? 1 : 0;
    const bDone = b.completed ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;

    const aMissed = a.missed_last_scheduled || a.missed_yesterday ? 1 : 0;
    const bMissed = b.missed_last_scheduled || b.missed_yesterday ? 1 : 0;
    if (aMissed !== bMissed) return bMissed - aMissed;

    const aRisk = a.at_risk ? 1 : 0;
    const bRisk = b.at_risk ? 1 : 0;
    if (aRisk !== bRisk) return bRisk - aRisk;

    const aStreak = Number(a.stats?.current_streak || 0);
    const bStreak = Number(b.stats?.current_streak || 0);
    if ((aStreak > 0) !== (bStreak > 0)) return bStreak > 0 ? 1 : -1;

    const aRate = Number(a.stats?.completion_rate ?? 0);
    const bRate = Number(b.stats?.completion_rate ?? 0);
    if (aRate !== bRate) return aRate - bRate;

    if (aStreak !== bStreak) return bStreak - aStreak;
    return Number(a.id) - Number(b.id);
  });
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

export function createdLocalDate(createdAt, timeZone) {
  if (!createdAt) return null;
  const value = new Date(`${String(createdAt).replace(' ', 'T')}Z`);
  return Number.isNaN(value.valueOf()) ? null : localDateInZone(value, timeZone);
}
