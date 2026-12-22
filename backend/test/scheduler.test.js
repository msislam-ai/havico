import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandEventOccurrences,
  expandScheduleOccurrences,
  findOverlaps,
  isEventOccurrence,
  sqlUtcToEpoch,
  zonedDateTimeToEpoch,
  epochToZonedParts,
  weekdayMask,
} from '../src/services/scheduler.js';

test('recurrence respects selected weekdays and interval across year boundaries', () => {
  const event = {
    recurrence: 'weekly',
    recurrence_interval: 2,
    recurrence_days_of_week: weekdayMask('2026-12-28'),
  };
  assert.equal(isEventOccurrence(event, '2026-12-28', '2027-01-11'), true);
  assert.equal(isEventOccurrence(event, '2026-12-28', '2027-01-04'), false);
  assert.equal(isEventOccurrence(event, '2026-12-28', '2027-01-12'), false);
});

test('monthly and yearly recurrence clamp short months to their final day', () => {
  assert.equal(isEventOccurrence({ recurrence: 'monthly', recurrence_interval: 1 }, '2026-01-31', '2026-02-28'), true);
  assert.equal(isEventOccurrence({ recurrence: 'yearly', recurrence_interval: 1 }, '2024-02-29', '2025-02-28'), true);
  assert.equal(isEventOccurrence({ recurrence: 'yearly', recurrence_interval: 1 }, '2024-02-29', '2025-03-28'), false);
});

test('zoned date-time conversion handles DST and rejects nonexistent local times', () => {
  const valid = zonedDateTimeToEpoch('2026-03-08', '03:30', 'America/New_York');
  assert.equal(new Date(valid).toISOString(), '2026-03-08T07:30:00.000Z');
  assert.throws(() => zonedDateTimeToEpoch('2026-03-08', '02:30', 'America/New_York'), /does not exist/);

  const repeated = zonedDateTimeToEpoch('2026-11-01', '01:30', 'America/New_York');
  assert.deepEqual(epochToZonedParts(repeated, 'America/New_York'), { date: '2026-11-01', time: '01:30:00' });
});

test('UTC conversion accepts both MySQL datetime values and ISO timestamps', () => {
  const expected = Date.parse('2026-12-21T09:30:00.000Z');
  assert.equal(sqlUtcToEpoch('2026-12-21 09:30:00'), expected);
  assert.equal(sqlUtcToEpoch('2026-12-21T09:30:00.000Z'), expected);
});

test('recurring calendar items skip local times that do not exist on a DST transition', () => {
  const events = expandEventOccurrences({
    id: 33,
    title: 'Early check-in',
    starts_at: '2026-03-07 07:30:00',
    ends_at: '2026-03-07 08:00:00',
    all_day: 0,
    recurrence: 'daily',
    recurrence_interval: 1,
  }, '2026-03-07', '2026-03-09', 'America/New_York');
  const routines = expandScheduleOccurrences({
    id: 44,
    title: 'Early routine',
    start_time: '02:30:00',
    end_time: '03:00:00',
    date: null,
    days_of_week: 127,
    recurrence_unit: 'daily',
    recurrence_interval: 1,
    active_from: '2026-03-07',
    active_until: '2026-03-09',
    created_at: '2026-03-07 00:00:00',
  }, '2026-03-07', '2026-03-09', 'America/New_York');

  assert.deepEqual(events.map((item) => item.occurrence_date), ['2026-03-07', '2026-03-09']);
  assert.deepEqual(routines.map((item) => item.occurrence_date), ['2026-03-07', '2026-03-09']);
});

test('recurring events preserve their local start time through daylight-saving changes', () => {
  const occurrences = expandEventOccurrences({
    id: 8,
    title: 'Morning review',
    starts_at: '2026-03-07 14:00:00',
    ends_at: '2026-03-07 14:30:00',
    all_day: 0,
    recurrence: 'daily',
    recurrence_interval: 1,
    recurrence_until: '2026-03-09',
  }, '2026-03-07', '2026-03-09', 'America/New_York');
  assert.deepEqual(
    occurrences.map((item) => epochToZonedParts(Date.parse(`${item.starts_at.replace(' ', 'T')}Z`), 'America/New_York').time),
    ['09:00:00', '09:00:00', '09:00:00']
  );
});

test('a moved recurring occurrence appears on its override date, not just its original date', () => {
  const occurrence = expandEventOccurrences({
    id: 21,
    title: 'Planning session',
    starts_at: '2026-03-01 09:00:00',
    ends_at: '2026-03-01 10:00:00',
    all_day: 0,
    recurrence: 'daily',
    recurrence_interval: 1,
    recurrence_until: '2026-03-03',
  }, '2026-04-15', '2026-04-15', 'UTC', [{
    occurrence_date: '2026-03-03',
    status: 'overridden',
    override_data: {
      title: 'Rescheduled planning',
      starts_at: '2026-04-15 13:00:00',
      ends_at: '2026-04-15 14:00:00',
      all_day: 0,
    },
  }]);

  assert.equal(occurrence.length, 1);
  assert.equal(occurrence[0].occurrence_date, '2026-03-03');
  assert.equal(occurrence[0].title, 'Rescheduled planning');
  assert.equal(occurrence[0].starts_at, '2026-04-15 13:00:00');
});

test('conflict detection reports real overlaps but permits adjacent events', () => {
  const base = { starts_at: '2026-12-21 09:00:00', ends_at: '2026-12-21 10:00:00', status: 'scheduled' };
  const candidate = [{ ...base, id: 'event:1:2026-12-21' }];
  const overlap = { ...base, id: 'routine:2:2026-12-21', title: 'Routine' };
  const adjacent = { ...base, id: 'event:3:2026-12-21', starts_at: '2026-12-21 10:00:00', ends_at: '2026-12-21 11:00:00' };
  assert.equal(findOverlaps(candidate, [overlap]).length, 1);
  assert.equal(findOverlaps(candidate, [adjacent]).length, 0);
});
