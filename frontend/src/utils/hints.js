const STORAGE_KEY = 'havico:hints:dismissed';

function readDismissed() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(set) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage quota or privacy mode errors.
  }
}

export function isHintDismissed(hintId) {
  if (!hintId) return false;
  return readDismissed().has(hintId);
}

export function dismissHint(hintId) {
  if (!hintId) return;
  const set = readDismissed();
  set.add(hintId);
  writeDismissed(set);
}

export function resetHint(hintId) {
  if (!hintId) return;
  const set = readDismissed();
  set.delete(hintId);
  writeDismissed(set);
}

export function resetAllHints() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
