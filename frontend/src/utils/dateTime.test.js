import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDate, formatTime } from './dateTime.js';

test('date-only values retain their calendar day in extreme time zones', () => {
  assert.equal(formatDate('2026-03-08', { dateFormat: 'dmy', timeZone: 'Pacific/Kiritimati' }), '08/03/2026');
  assert.equal(formatDate('2026-03-08', { dateFormat: 'ymd', timeZone: 'Pacific/Pago_Pago' }), '2026-03-08');
});

test('time format preference selects a 24-hour or 12-hour clock', () => {
  assert.equal(formatTime('2026-03-08T13:05:00Z', { timeZone: 'UTC', timeFormat: '24h' }), '13:05');
  assert.match(formatTime('2026-03-08T13:05:00Z', { timeZone: 'UTC', timeFormat: '12h' }), /1:05/);
});
