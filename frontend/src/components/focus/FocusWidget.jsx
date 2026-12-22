import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Pause, Play, Square } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useFocusTimer } from '../../context/FocusTimerContext';
import { api } from '../../services/api';
import { formatCountdown } from '../../utils/focusTimer';
import { Card, CardBody, CardHeader } from '../ui/Card';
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
    lastFinished,
    startTimer,
    pauseTimer,
    resumeTimer,
    cancelTimer,
  } = useFocusTimer();
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(null);

  const loadStats = useCallback(async () => {
    setStatsError(null);
    try {
      setStats(await api.get('/focus-sessions/stats'));
    } catch (err) {
      setStatsError(err);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (lastFinished) loadStats();
  }, [lastFinished, loadStats]);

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
  const progress = stats?.daily_target_seconds
    ? Math.min(100, Math.round((stats.focus_seconds / stats.daily_target_seconds) * 100))
    : 0;

  return (
    <Card className="hv-widget hv-focus-widget">
      <CardHeader>
        <h3 className="hv-widget__title">Focus Timer</h3>
        <Link to="/focus">Open timer <ArrowRight size={14} aria-hidden /></Link>
      </CardHeader>
      <CardBody>
        {statsError && (
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load focus summary"
            text={statsError.message}
            action={<Button variant="primary" onClick={loadStats}>Try again</Button>}
          />
        )}
        {!stats && !statsError && (
          <div aria-busy="true"><Skeleton height={24} /><Skeleton height={12} style={{ marginTop: 12 }} /></div>
        )}
        <div className="hv-focus-widget__timer">
          <Badge tone={timer?.mode === 'focus' ? 'primary' : undefined}>
            {timer ? modeLabel[timer.mode] : 'Ready to focus'}
          </Badge>
          {timer ? (
            <strong role="timer" aria-label={`${formatCountdown(remainingSeconds)} remaining`}>
              {formatCountdown(remainingSeconds)}
            </strong>
          ) : (
            <strong>{prefs.pomodoro_focus_min} min</strong>
          )}
        </div>
        <div className="hv-focus-widget__controls">
          {!timer ? (
            <Button
              variant="primary"
              size="sm"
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
                <Button size="sm" icon={Pause} disabled={Boolean(action)} loading={action === 'pause'} onClick={pause}>Pause</Button>
              ) : (
                <Button variant="primary" size="sm" icon={Play} disabled={Boolean(action)} loading={action === 'resume'} onClick={() => run(resumeTimer, 'Timer resumed.')}>Resume</Button>
              )}
              <Button variant="ghost" size="sm" iconOnly disabled={Boolean(action)} loading={action === 'cancel'} onClick={stop} aria-label="Stop focus session">
                <Square size={15} aria-hidden />
              </Button>
            </>
          )}
        </div>
        {timerError && <p className="hv-alert" role="alert">{timerError.message}</p>}
        {stats && (
          <>
            <div className="hv-focus-widget__summary">
              <span>{formatMinutes(stats.focus_seconds)} focused today</span>
              <span>{stats.completed_sessions} completed focus sessions</span>
            </div>
            <div className="hv-task-progress" role="progressbar" aria-label="Daily focus target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <span style={{ width: `${progress}%` }} />
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
