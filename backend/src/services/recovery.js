import { addDays, isDateString } from './habits.js';

function daysBetween(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

function isPausedOn(date, pauses) {
  return pauses.some((pause) => date >= pause.paused_on && (!pause.resumed_on || date < pause.resumed_on));
}

function pausedDaysThrough(pauses, checkIns, startDate, today) {
  const endLimit = addDays(today, 1);
  return pauses.reduce((total, pause) => {
    const start = pause.paused_on < startDate ? startDate : pause.paused_on;
    const end = pause.resumed_on && pause.resumed_on < endLimit ? pause.resumed_on : endLimit;
    const pausedDays = Math.max(0, daysBetween(start, end));
    const completedDuringPause = checkIns.filter((date) => date >= start && date < end).length;
    return total + Math.max(0, pausedDays - completedDuringPause);
  }, 0);
}

function hasOnlyPausedDaysBetween(start, end, pauses) {
  for (let date = addDays(start, 1); date < end; date = addDays(date, 1)) {
    if (!isPausedOn(date, pauses)) return false;
  }
  return true;
}

function streakLength(dates, pauses) {
  let longest = 0;
  let run = 0;
  let previous = null;
  for (const date of dates) {
    run = previous && hasOnlyPausedDaysBetween(previous, date, pauses) ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = date;
  }
  return longest;
}

function currentStreak(dates, pauses, attempt, today) {
  if (!['active', 'paused'].includes(attempt.status)) return 0;
  const checkIns = new Set(dates);
  let cursor = today;
  if (attempt.status === 'active' && !checkIns.has(today)) cursor = addDays(today, -1);

  let streak = 0;
  while (cursor >= attempt.start_date) {
    if (isPausedOn(cursor, pauses) && !checkIns.has(cursor)) {
      cursor = addDays(cursor, -1);
      continue;
    }
    if (!checkIns.has(cursor)) break;
    streak++;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function calculateAttemptProgress(attempt, checkInDates, pauses, today) {
  const dates = [...new Set(checkInDates)]
    .filter((date) => isDateString(date) && date >= attempt.start_date && date <= today)
    .sort();
  const completedDays = dates.length;
  const targetDays = Number(attempt.target_days);
  const pauseDays = pausedDaysThrough(pauses, dates, attempt.start_date, today);
  const progress = targetDays ? Math.min(100, Math.round((completedDays / targetDays) * 100)) : 0;

  return {
    days_completed: completedDays,
    days_remaining: attempt.status === 'completed' ? 0 : Math.max(0, targetDays - completedDays),
    current_streak: currentStreak(dates, pauses, attempt, today),
    longest_streak: streakLength(dates, pauses),
    completion_percentage: progress,
    target_date: addDays(attempt.start_date, Math.max(0, targetDays - 1 + pauseDays)),
  };
}
