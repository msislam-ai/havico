import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateHabitMissedInfo,
  calculateHabitStats,
  dayCountInMonth,
  isHabitScheduled,
  isDateString,
  localDateInZone,
  rankTodayHabits,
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

test('missed habit detection and ranking put missed and older habits ahead of brand new habits', () => {
  const today = '2026-12-24';
  const missedInfo = calculateHabitMissedInfo(
    { frequency: 'daily', created_local_date: '2026-12-20' },
    ['2026-12-20', '2026-12-21'],
    today
  );
  assert.equal(missedInfo.missed_yesterday, true);
  assert.equal(missedInfo.missed_last_scheduled, true);
  assert.equal(missedInfo.missed_count_7d, 2);
  assert.equal(missedInfo.at_risk, true);

  const onTrackInfo = calculateHabitMissedInfo(
    { frequency: 'daily', created_local_date: '2026-12-20' },
    ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'],
    today
  );
  assert.equal(onTrackInfo.missed_yesterday, false);
  assert.equal(onTrackInfo.at_risk, false);

  const ranked = rankTodayHabits([
    { id: 99, name: 'New habit', completed: false, missed_yesterday: false, missed_last_scheduled: false, at_risk: false, stats: { current_streak: 0, completion_rate: 0 } },
    { id: 5, name: 'Missed habit', completed: false, ...missedInfo, stats: { current_streak: 0, completion_rate: 50 } },
    { id: 3, name: 'Active streak habit', completed: false, ...onTrackInfo, stats: { current_streak: 4, completion_rate: 100 } },
    { id: 1, name: 'Completed habit', completed: true, ...missedInfo, stats: { current_streak: 2, completion_rate: 80 } },
  ]);

  assert.deepEqual(ranked.map((h) => h.name), [
    'Missed habit',
    'Active streak habit',
    'New habit',
    'Completed habit',
  ]);
});
