import assert from 'node:assert/strict';
import test from 'node:test';
import notificationsRouter from '../src/routes/notifications.js';
import { requireAuth } from '../src/middleware/auth.js';
import {
  categoryEnabled,
  expandUserReminderOccurrences,
  quietHoursEndEpoch,
} from '../src/services/notifications.js';

test('notification and reminder routes require Firebase authentication', () => {
  assert.equal(notificationsRouter.stack[0].handle, requireAuth);
});

test('daily reminders keep their account-local time across daylight-saving changes', () => {
  const occurrences = expandUserReminderOccurrences({
    scheduled_at: '2026-03-06 14:30:00',
    recurrence: { frequency: 'daily', interval: 1 },
  }, 'America/New_York', '2026-03-06', '2026-03-10');
  assert.deepEqual(
    occurrences.map((occurrence) => occurrence.scheduled_at),
    [
      '2026-03-06 14:30:00',
      '2026-03-07 14:30:00',
      '2026-03-08 13:30:00',
      '2026-03-09 13:30:00',
      '2026-03-10 13:30:00',
    ]
  );
});

test('weekly reminder occurrences respect selected weekdays, intervals and end dates', () => {
  const occurrences = expandUserReminderOccurrences({
    scheduled_at: '2026-01-05 09:00:00',
    recurrence: { frequency: 'weekly', interval: 2, weekdays: [1, 3], ends_at: '2026-01-21' },
  }, 'UTC', '2026-01-01', '2026-01-31');
  assert.deepEqual(
    occurrences.map((occurrence) => occurrence.occurrence_key.slice(0, 10)),
    ['2026-01-05', '2026-01-07', '2026-01-19', '2026-01-21']
  );
});

test('quiet hours return the next local end time for same-day and overnight ranges', () => {
  assert.equal(
    new Date(quietHoursEndEpoch(Date.parse('2026-12-21T23:30:00Z'), 'UTC', '22:00', '08:00')).toISOString(),
    '2026-12-22T08:00:00.000Z'
  );
  assert.equal(
    new Date(quietHoursEndEpoch(Date.parse('2026-12-21T07:30:00Z'), 'UTC', '22:00', '08:00')).toISOString(),
    '2026-12-21T08:00:00.000Z'
  );
  assert.equal(quietHoursEndEpoch(Date.parse('2026-12-21T12:00:00Z'), 'UTC', '22:00', '08:00'), null);
});

test('quiet hours skip a nonexistent local end time at the daylight-saving transition', () => {
  assert.equal(
    new Date(quietHoursEndEpoch(Date.parse('2026-03-08T06:45:00Z'), 'America/New_York', '01:00', '02:30')).toISOString(),
    '2026-03-08T07:00:00.000Z'
  );
});

test('category preferences default on and honor explicit category opt-outs', () => {
  assert.equal(categoryEnabled({ notification_categories: null }, 'task'), true);
  assert.equal(categoryEnabled({ notification_categories: '{"task":false}' }, 'task'), false);
  assert.equal(categoryEnabled({ notification_categories: '{"task":false}' }, 'event'), true);
});
