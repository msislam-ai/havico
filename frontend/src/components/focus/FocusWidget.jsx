import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Pause, Play, Square } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useFocusTimer } from '../../context/FocusTimerContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { formatCountdown } from '../../utils/focusTimer';
import { ProgressBar, ProgressRing } from '../ui/Progress';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';

const modeLabel = { focus: 'Focus', short_break: 'Short break', long_break: 'Long break' };

function formatMinutes(seconds) {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes} min`;
}

export default function FocusWidget() {
  const { profile } = useAuth();
  const toast = useToast();
  const {
    timer,
    remainingSeconds,
    loading: timerLoading,
    action,
    error: timerError,
    startTimer,
    pauseTimer,
    resumeTimer,
    cancelTimer,
  } = useFocusTimer();
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(null);
  const requestIdRef = useRef(0);

  const loadStats = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setStatsError(null);
    try {
      const next = await api.get('/focus-sessions/stats');
      if (requestId !== requestIdRef.current) return;
      setStats(next);
      setStatsError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setStatsError(err);
    }
  }, []);

  useEffect(() => {
    loadStats();
    const stopData = subscribeDataChange(
      ['/focus-sessions', '/focus', '/users/me/preferences', '/users/me'],
      () => loadStats({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => loadStats({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [loadStats]);

  const run = async (operation, successMessage) => {
    try {
      await operation();
      if (successMessage) toast.success(successMessage);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const stop = async () => {
    try {
      const session = await cancelTimer();
      toast.info(session?.status === 'completed' ? 'Focus session completed.' : 'Session stopped.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const pause = async () => {
    try {
      const session = await pauseTimer();
      toast.success(session ? 'Focus session completed.' : 'Timer paused.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const prefs = profile.preferences;
  const targetProgress = stats?.daily_target_seconds
    ? Math.min(100, Math.round((stats.focus_seconds / stats.daily_target_seconds) * 100))
    : 0;
  const sessionProgress = timer?.planned_seconds
    ? Math.min(100, Math.round(((timer.planned_seconds - remainingSeconds) / timer.planned_seconds) * 100))
    : targetProgress;

  return (
    <section className="hv-focus-inst" aria-label="Focus Timer">
      <div className="hv-focus-inst__head">
        <h2>Focus Timer</h2>
        <Link to="/focus" className="hv-w-link">
          Full view <ArrowRight size={14} aria-hidden />
        </Link>
      </div>

      <div className="hv-focus-inst__dial">
        <div className="hv-focus-inst__clock-wrap">
          <Badge tone={timer?.status === 'paused' ? 'warning' : timer?.mode === 'focus' ? 'primary' : undefined}>
            {timer ? `${modeLabel[timer.mode]}${timer.status === 'paused' ? ' · Paused' : ''}` : 'Ready to focus'}
          </Badge>
          {timer ? (
            <strong className="hv-focus-inst__clock" role="timer" aria-label={`${formatCountdown(remainingSeconds)} remaining`}>
              {formatCountdown(remainingSeconds)}
            </strong>
          ) : (
            <strong className="hv-focus-inst__clock">{prefs.pomodoro_focus_min}:00</strong>
          )}
        </div>

        <ProgressRing
          value={sessionProgress}
          size={64}
          stroke={5}
          tone={timer?.status === 'paused' ? 'warning' : undefined}
          label={timer ? 'Active session progress' : 'Daily focus target progress'}
        />
      </div>

      <div className="hv-focus-inst__controls">
        {!timer ? (
          <Button
            variant="primary"
            icon={Play}
            disabled={Boolean(action)}
            loading={action === 'start' || timerLoading}
            onClick={() => run(() => startTimer('focus', prefs.pomodoro_focus_min), 'Focus session started.')}
          >
            Start focus
          </Button>
        ) : (
          <>
            {timer.status === 'running' ? (
              <Button variant="secondary" icon={Pause} disabled={Boolean(action)} loading={action === 'pause'} onClick={pause}>
                Pause
              </Button>
            ) : (
              <Button variant="primary" icon={Play} disabled={Boolean(action)} loading={action === 'resume'} onClick={() => run(resumeTimer, 'Timer resumed.')}>
                Resume
              </Button>
            )}
            <Button
              variant="ghost"
              icon={Square}
              disabled={Boolean(action)}
              loading={action === 'cancel'}
              onClick={stop}
              aria-label="Stop focus session"
            >
              Stop
            </Button>
          </>
        )}
      </div>

      {timerError && <p className="hv-alert" role="alert">{timerError.message}</p>}

      {statsError ? (
        <EmptyState
          compact
          icon={AlertTriangle}
          title="Couldn't load focus summary"
          text={statsError.message}
          action={<Button variant="secondary" size="sm" onClick={() => loadStats()}>Try again</Button>}
        />
      ) : !stats ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={12} width="70%" />
          <Skeleton height={6} />
        </div>
      ) : (
        <div className="hv-focus-inst__foot">
          <div className="hv-focus-inst__stats">
            <span>{formatMinutes(stats.focus_seconds)} focused today</span>
            <span>{stats.completed_sessions} session{stats.completed_sessions === 1 ? '' : 's'}</span>
          </div>
          <ProgressBar value={targetProgress} size="sm" label="Daily focus target" />
        </div>
      )}
    </section>
  );
}
