import assert from 'node:assert/strict';
import test from 'node:test';
import recoveryRouter, { loadOwnedChallenge } from '../src/routes/recovery.js';
import { requireAuth } from '../src/middleware/auth.js';
import { calculateAttemptProgress } from '../src/services/recovery.js';
import { localDateInZone } from '../src/services/habits.js';

test('check-in-only progress counts distinct check-in days and breaks streaks at missed days', () => {
  const attempt = { start_date: '2026-12-19', target_days: 5, status: 'active' };
  const stats = calculateAttemptProgress(
    attempt,
    ['2026-12-19', '2026-12-19', '2026-12-20', '2026-12-22'],
    [],
    '2026-12-22'
  );

  assert.equal(stats.days_completed, 3);
  assert.equal(stats.days_remaining, 2);
  assert.equal(stats.completion_percentage, 60);
  assert.equal(stats.current_streak, 1);
  assert.equal(stats.longest_streak, 2);
});

test('paused dates do not break check-in streaks or count toward the target date', () => {
  const attempt = { start_date: '2026-12-19', target_days: 5, status: 'active' };
  const pauses = [{ paused_on: '2026-12-20', resumed_on: '2026-12-21' }];
  const stats = calculateAttemptProgress(
    attempt,
    ['2026-12-19', '2026-12-21', '2026-12-22'],
    pauses,
    '2026-12-22'
  );

  assert.equal(stats.days_completed, 3);
  assert.equal(stats.current_streak, 3);
  assert.equal(stats.longest_streak, 3);
  assert.equal(stats.target_date, '2026-12-24');
});

test('an open pause freezes the streak and extends the target date through today', () => {
  const attempt = { start_date: '2026-12-19', target_days: 5, status: 'paused' };
  const stats = calculateAttemptProgress(
    attempt,
    ['2026-12-19'],
    [{ paused_on: '2026-12-20', resumed_on: null }],
    '2026-12-22'
  );

  assert.equal(stats.current_streak, 1);
  assert.equal(stats.target_date, '2026-12-26');
});

test('tracking dates use the authenticated timezone around local midnight', () => {
  const instant = new Date('2026-12-21T18:30:00.000Z');
  assert.equal(localDateInZone(instant, 'Asia/Dhaka'), '2026-12-22');
  assert.equal(localDateInZone(instant, 'America/Los_Angeles'), '2026-12-21');
});

test('recovery router applies Firebase authentication before its endpoints', () => {
  assert.equal(recoveryRouter.stack[0].handle, requireAuth);
});

test('challenge lookup scopes the challenge ID to the authenticated user', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      return [params[1] === 41 ? [{ id: 8, user_id: 41 }] : []];
    },
  };

  assert.deepEqual(await loadOwnedChallenge(41, '8', executor), { id: 8, user_id: 41 });
  assert.match(statements[0].sql, /id = \? AND user_id = \?/);
  assert.deepEqual(statements[0].params, ['8', 41]);
  await assert.rejects(loadOwnedChallenge(42, '8', executor), (error) => error.status === 404);
});
