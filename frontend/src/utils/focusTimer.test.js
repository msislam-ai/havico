import assert from 'node:assert/strict';
import test from 'node:test';
import {
  focusCycleProgress,
  formatCountdown,
  nextBreakMode,
  timerFromServer,
  timerRemaining,
} from './focusTimer.js';

test('countdown derives from an absolute target and catches up after background sleep', () => {
  const startedAt = 1_000_000;
  const timer = timerFromServer({ status: 'running', remaining_seconds: 1500 }, startedAt);

  assert.equal(timerRemaining(timer, startedAt + 1000), 1499);
  assert.equal(timerRemaining(timer, startedAt + 600_000), 900);
  assert.equal(timerRemaining(timer, startedAt + 2_000_000), 0);
});

test('paused timer holds its remaining duration across refreshes', () => {
  const paused = timerFromServer({ status: 'paused', remaining_seconds: 420 }, 1_000_000);
  assert.equal(timerRemaining(paused, 1_000_000 + 86_400_000), 420);
});

test('session mode progress selects a long break at the configured interval', () => {
  assert.equal(nextBreakMode(2, 4), 'short_break');
  assert.equal(nextBreakMode(4, 4), 'long_break');
  assert.equal(focusCycleProgress(3, 4), 3);
  assert.equal(focusCycleProgress(5, 4), 4);
});

test('countdown formatting supports minute and hour durations', () => {
  assert.equal(formatCountdown(65), '01:05');
  assert.equal(formatCountdown(3661), '01:01:01');
});
