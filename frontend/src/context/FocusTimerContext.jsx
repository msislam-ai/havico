import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { api } from '../services/api';
import { formatCountdown, timerFromServer, timerRemaining } from '../utils/focusTimer';
import { notifyRewards } from '../utils/rewardToast';

const FocusTimerContext = createContext(null);
const STORAGE_PREFIX = 'havico:focus-timer:';

function readSnapshot(key) {
  if (!key) return { snapshot: null, error: null };
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (
      value &&
      ((typeof value.id === 'string' && /^\d+$/.test(value.id)) || Number.isSafeInteger(value.id)) &&
      ['running', 'paused'].includes(value.status) &&
      Number.isFinite(value.targetAt) &&
      Number.isFinite(value.planned_seconds)
    ) return { snapshot: value, error: null };
  } catch {
    return { snapshot: null, error: new Error('The saved browser timer state could not be read.') };
  }
  return { snapshot: null, error: null };
}

function saveSnapshot(key, timer) {
  if (!key) return true;
  try {
    if (timer) localStorage.setItem(key, JSON.stringify(timer));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function FocusTimerProvider({ children }) {
  const { authReady, profile } = useAuth();
  const toast = useToast();
  const userId = profile?.user?.id;
  const storageKey = userId ? `${STORAGE_PREFIX}${userId}` : null;
  const [timer, setTimer] = useState(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [action, setAction] = useState(null);
  const [error, setError] = useState(null);
  const [lastFinished, setLastFinished] = useState(null);
  const loadedKey = useRef(null);
  const completionKey = useRef(null);
  const completionInFlight = useRef(false);
  const originalTitle = useRef(null);

  const refreshActive = useCallback(async () => {
    if (!storageKey) return null;
    try {
      const { active } = await api.get('/focus-sessions/active');
      const next = timerFromServer(active, Date.now());
      if (next && timerRemaining(next) === 0) completionKey.current = null;
      setNow(Date.now());
      loadedKey.current = storageKey;
      setTimer(next);
      setError(null);
      return next;
    } catch (err) {
      setError(err);
      throw err;
    }
  }, [storageKey]);

  useEffect(() => {
    if (!authReady) return undefined;
    if (!storageKey) {
      setTimer(null);
      setLoading(false);
      setLastFinished(null);
      loadedKey.current = null;
      return undefined;
    }

    let cancelled = false;
    const { snapshot, error: snapshotError } = readSnapshot(storageKey);
    if (snapshot) setTimer(snapshot);
    if (snapshotError) setError(snapshotError);
    setLastFinished(null);
    setLoading(true);
    if (!snapshotError) setError(null);
    api.get('/focus-sessions/active')
      .then(({ active }) => {
        if (cancelled) return;
        const next = timerFromServer(active, Date.now());
        loadedKey.current = storageKey;
        setTimer(next);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, storageKey]);

  useEffect(() => {
    if (loadedKey.current === storageKey && !saveSnapshot(storageKey, timer)) {
      setError(new Error('Browser recovery storage is unavailable; the server session remains saved.'));
    }
  }, [storageKey, timer]);

  useEffect(() => {
    if (timer?.status !== 'running') return undefined;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timer?.status]);

  useEffect(() => {
    if (!storageKey) return undefined;
    const refresh = () => {
      if (document.visibilityState === 'visible') refreshActive().catch(() => {});
    };
    const onStorage = (event) => {
      if (event.key !== storageKey) return;
      if (!event.newValue) {
        refreshActive().catch(() => {});
        return;
      }
      const { snapshot, error: snapshotError } = readSnapshot(storageKey);
      if (snapshot) {
        setNow(Date.now());
        setTimer(snapshot);
      } else {
        if (snapshotError) setError(snapshotError);
        refreshActive().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, [refreshActive, storageKey]);

  const startTimer = useCallback(async (mode, durationMinutes, title = null) => {
    setAction('start');
    setError(null);
    try {
      const { active } = await api.post('/focus-sessions', {
        mode,
        ...(durationMinutes !== undefined ? { duration_minutes: durationMinutes } : {}),
        ...(title ? { title } : {}),
      });
      const next = timerFromServer(active, Date.now());
      loadedKey.current = storageKey;
      setNow(Date.now());
      completionKey.current = null;
      setLastFinished(null);
      setTimer(next);
      return next;
    } catch (err) {
      if (err.status === 409) refreshActive().catch(() => {});
      setError(err);
      throw err;
    } finally {
      setAction(null);
    }
  }, [refreshActive, storageKey]);

  const changeTimerState = useCallback(async (operation) => {
    setAction(operation);
    setError(null);
    try {
      const result = await api.post(`/focus-sessions/active/${operation}`, {});
      loadedKey.current = storageKey;
      if (result.session) {
        setLastFinished(result.session);
        setTimer(null);
      } else {
        setTimer(timerFromServer(result.active, Date.now()));
      }
      setNow(Date.now());
      return result.session || null;
    } catch (err) {
      setError(err);
      throw err;
    } finally {
      setAction(null);
    }
  }, [storageKey]);

  const completeTimer = useCallback(async () => {
    if (!timer || completionInFlight.current) return null;
    completionInFlight.current = true;
    setAction('complete');
    try {
      const { session, rewards } = await api.post('/focus-sessions/active/complete', {});
      loadedKey.current = storageKey;
      setLastFinished(session);
      setTimer(null);
      completionKey.current = null;
      setError(null);
      notifyRewards(toast, rewards);
      return session;
    } catch (err) {
      setError(err);
      throw err;
    } finally {
      completionInFlight.current = false;
      setAction(null);
    }
  }, [storageKey, timer, toast]);

  const cancelTimer = useCallback(async () => {
    if (!timer || completionInFlight.current) return null;
    completionInFlight.current = true;
    setAction('cancel');
    try {
      const { session } = await api.post('/focus-sessions/active/cancel', {});
      loadedKey.current = storageKey;
      setLastFinished(session);
      setTimer(null);
      completionKey.current = null;
      setError(null);
      return session;
    } catch (err) {
      setError(err);
      throw err;
    } finally {
      completionInFlight.current = false;
      setAction(null);
    }
  }, [storageKey, timer]);

  const remaining = timerRemaining(timer, now);
  useEffect(() => {
    if (loading || timer?.status !== 'running' || remaining > 0) return;
    const key = timer.id;
    if (completionKey.current === key || completionInFlight.current) return;
    completionKey.current = key;
    completeTimer().catch(() => {});
  }, [completeTimer, loading, remaining, timer]);

  useEffect(() => {
    if (timer?.status === 'running') {
      if (originalTitle.current === null) originalTitle.current = document.title;
      document.title = `${formatCountdown(remaining)} - Focus Timer`;
    } else if (originalTitle.current !== null) {
      document.title = originalTitle.current;
      originalTitle.current = null;
    }
  }, [remaining, timer?.status]);

  useEffect(() => () => {
    if (originalTitle.current !== null) document.title = originalTitle.current;
  }, []);

  const value = useMemo(() => ({
    timer,
    remainingSeconds: remaining,
    loading,
    action,
    error,
    lastFinished,
    startTimer,
    pauseTimer: () => changeTimerState('pause'),
    resumeTimer: () => changeTimerState('resume'),
    completeTimer,
    cancelTimer,
    refreshActive,
  }), [
    timer,
    remaining,
    loading,
    action,
    error,
    lastFinished,
    startTimer,
    changeTimerState,
    completeTimer,
    cancelTimer,
    refreshActive,
  ]);

  return <FocusTimerContext.Provider value={value}>{children}</FocusTimerContext.Provider>;
}

export function useFocusTimer() {
  const context = useContext(FocusTimerContext);
  if (!context) throw new Error('useFocusTimer must be used within FocusTimerProvider');
  return context;
}
