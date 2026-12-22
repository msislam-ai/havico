import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateHabitStats,
  dayCountInMonth,
  isHabitScheduled,
  isDateString,
  localDateInZone,
  weekStart,
} from '../src/services/habits.js';

test('daily and selected-day schedules use Sunday-based weekday bits', () => {
  const selected = { frequency: 'days', days_of_week: (1 << 1) | (1 << 3) | (1 << 5) };
  assert.equal(isHabitScheduled(selected, '2026-12-21'), true);
  assert.equal(isHabitScheduled(selected, '2026-12-22'), false);
  assert.equal(isHabitScheduled({ frequency: 'daily' }, '2026-12-22'), true);
});

test('selected-day streak ignores unscheduled days but resets on a missed scheduled day', () => {
  const habit = {
    frequency: 'days',
    days_of_week: (1 << 1) | (1 << 3) | (1 << 5),
    created_local_date: '2026-12-14',
  };
  const stats = calculateHabitStats(habit, ['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-21'], '2026-12-22');
  assert.equal(stats.current_streak, 4);
  assert.equal(stats.longest_streak, 4);

  const missed = calculateHabitStats(habit, ['2026-12-14', '2026-12-16', '2026-12-18'], '2026-12-22');
  assert.equal(missed.current_streak, 0);
});

test('weekly streak counts consecutive weeks meeting quota and preserves an open current week', () => {
  const habit = { frequency: 'weekly', weekly_target: 2, created_local_date: '2026-12-07' };
  const dates = ['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-17', '2026-12-21'];
  const stats = calculateHabitStats(habit, dates, '2026-12-22', 1);
  assert.equal(stats.current_streak, 2);
  assert.equal(stats.longest_streak, 2);
  assert.equal(stats.current_week_completed, 1);
  assert.equal(stats.completion_rate, 100);
});

test('an unfinished current day is not counted as a missed opportunity', () => {
  const habit = { frequency: 'daily', created_local_date: '2026-12-21' };
  const stats = calculateHabitStats(habit, ['2026-12-21'], '2026-12-22');
  assert.equal(stats.completion_rate, 100);
  assert.equal(stats.current_streak, 1);
});

test('date and month helpers reject invalid dates and handle leap years', () => {
  assert.equal(isDateString('2026-02-29'), false);
  assert.equal(isDateString('2028-02-29'), true);
  assert.equal(dayCountInMonth('2028-02'), 29);
  assert.equal(weekStart('2026-12-21', 1), '2026-12-21');
  assert.equal(weekStart('2026-12-21', 0), '2026-12-20');
});

test('tracking dates follow the authenticated timezone around local midnight', () => {
  const instant = new Date('2026-12-21T18:30:00.000Z');
  assert.equal(localDateInZone(instant, 'Asia/Dhaka'), '2026-12-22');
  assert.equal(localDateInZone(instant, 'America/Los_Angeles'), '2026-12-21');
});
