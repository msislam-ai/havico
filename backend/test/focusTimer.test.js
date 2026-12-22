import assert from 'node:assert/strict';
import test from 'node:test';
import { elapsedSeconds, localDayUtcBounds, remainingSeconds, toIsoUtc } from '../src/services/focusTimer.js';

test('local day UTC bounds account for daylight-saving transitions', () => {
  const springForward = localDayUtcBounds('America/New_York', new Date('2026-03-08T16:00:00.000Z'));
  const fallBack = localDayUtcBounds('America/New_York', new Date('2026-11-01T16:00:00.000Z'));

  assert.equal((Date.parse(`${springForward.end}Z`) - Date.parse(`${springForward.start}Z`)) / 3600000, 23);
  assert.equal((Date.parse(`${fallBack.end}Z`) - Date.parse(`${fallBack.start}Z`)) / 3600000, 25);
});

test('elapsed time continues from absolute timestamps and excludes a pause', () => {
  const running = {
    started_at: '2026-12-21 09:00:00',
    status: 'running',
    paused_seconds: 0,
  };
  assert.equal(elapsedSeconds(running, Date.parse('2026-12-21T09:00:12.000Z')), 12);

  const paused = {
    ...running,
    status: 'paused',
    paused_at: '2026-12-21 09:00:20',
    paused_seconds: 5,
  };
  assert.equal(elapsedSeconds(paused, Date.parse('2026-12-21T10:00:00.000Z')), 15);
});

test('remaining time is derived from planned duration and elapsed wall time', () => {
  const session = {
    planned_seconds: 1500,
    elapsed_seconds: 900,
  };
  assert.equal(remainingSeconds(session), 600);
  assert.equal(remainingSeconds({ ...session, elapsed_seconds: 1800 }), 0);
});

test('MySQL UTC datetimes are serialized as UTC ISO timestamps', () => {
  assert.equal(toIsoUtc('2026-12-21 09:30:00'), '2026-12-21T09:30:00.000Z');
  assert.equal(toIsoUtc(null), null);
});
