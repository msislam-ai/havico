export function timerRemaining(timer, now = Date.now()) {
  if (!timer) return 0;
  if (timer.status === 'paused') return Math.max(0, Number(timer.remainingSeconds));
  return Math.max(0, Math.ceil((timer.targetAt - now) / 1000));
}

export function timerFromServer(active, now = Date.now()) {
  if (!active) return null;
  const remainingSeconds = Math.max(0, Number(active.remaining_seconds));
  return {
    ...active,
    remainingSeconds,
    targetAt: now + remainingSeconds * 1000,
  };
}

export function formatCountdown(seconds) {
  const remaining = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const secs = remaining % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

export function nextBreakMode(completedSessions, longBreakEvery) {
  return completedSessions >= longBreakEvery ? 'long_break' : 'short_break';
}

export function focusCycleProgress(completedSessions, longBreakEvery) {
  return Math.min(completedSessions, longBreakEvery);
}
