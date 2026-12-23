import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useFocusTimer } from '../context/FocusTimerContext';
import { api } from '../services/api';
import { focusCycleProgress, formatCountdown, nextBreakMode } from '../utils/focusTimer';
import { formatDateTime } from '../utils/dateTime';
import { ListRow, ListRows } from '../components/ui/ListRow';
import { ProgressBar } from '../components/ui/Progress';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import Section from '../components/ui/Section';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import HintBanner from '../components/ui/HintBanner';
import './Focus.css';

const MODES = [
  ['focus', 'Focus'],
  ['short_break', 'Short break'],
  ['long_break', 'Long break'],
];

const DURATION_KEYS = {
  focus: 'pomodoro_focus_min',
  short_break: 'short_break_min',
  long_break: 'long_break_min',
};

function durationLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes} min`;
}

function modeName(mode) {
  return MODES.find(([value]) => value === mode)?.[1] || mode;
}

export default function Focus() {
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
    completeTimer,
    cancelTimer,
    refreshActive,
  } = useFocusTimer();
  const prefs = profile.preferences;
  const [mode, setMode] = useState('focus');
  const [durationMinutes, setDurationMinutes] = useState(String(prefs.pomodoro_focus_min));
  const [report, setReport] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [reportError, setReportError] = useState(null);

  const loadReports = useCallback(async () => {
    setReportError(null);
    try {
      const [stats, history] = await Promise.all([
        api.get('/focus-sessions/stats'),
        api.get('/focus-sessions/history?limit=8'),
      ]);
      setReport(stats);
      setSessions(history.sessions);
      return stats;
    } catch (err) {
      setReportError(err);
      throw err;
    }
  }, []);

  useEffect(() => {
    loadReports().catch(() => {});
  }, [loadReports]);

  useEffect(() => {
    if (!lastFinished) return;
    let cancelled = false;
    loadReports().then((stats) => {
      if (cancelled || lastFinished.status !== 'completed') return;
      const nextMode = lastFinished.mode === 'focus'
        ? nextBreakMode(stats.sessions_since_long_break, prefs.long_break_every)
        : 'focus';
      setMode(nextMode);
      setDurationMinutes(String(prefs[DURATION_KEYS[nextMode]]));
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lastFinished, loadReports, prefs]);

  const selectedMode = timer?.mode || mode;
  const selectedDuration = timer ? timer.planned_seconds / 60 : Number(durationMinutes);
  const initialSeconds = Math.max(0, (Number.isFinite(selectedDuration) ? selectedDuration : 0) * 60);
  const shownSeconds = timer ? remainingSeconds : initialSeconds;
  const progressPercent = timer?.planned_seconds
    ? Math.min(100, Math.max(0, ((timer.planned_seconds - remainingSeconds) / timer.planned_seconds) * 100))
    : 0;
  const cycleProgress = useMemo(
    () => (report ? focusCycleProgress(report.sessions_since_long_break, prefs.long_break_every) : 0),
    [report, prefs.long_break_every]
  );
  const maxDuration = selectedMode === 'focus' ? 180 : selectedMode === 'short_break' ? 60 : 120;
  const durationIsValid =
    Number.isInteger(Number(durationMinutes)) &&
    Number(durationMinutes) >= 1 &&
    Number(durationMinutes) <= maxDuration;
  const targetPercent = report?.daily_target_seconds
    ? Math.min(100, Math.round((report.focus_seconds / report.daily_target_seconds) * 100))
    : 0;

  const changeMode = (nextMode) => {
    setMode(nextMode);
    setDurationMinutes(String(prefs[DURATION_KEYS[nextMode]]));
  };

  const start = async () => {
    try {
      await startTimer(selectedMode, Number(durationMinutes));
      toast.success(`${modeName(selectedMode)} session started.`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const pause = async () => {
    try {
      const session = await pauseTimer();
      if (session) toast.success('Session completed.');
      else toast.success('Timer paused.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const resume = async () => {
    try {
      await resumeTimer();
      toast.success('Timer resumed.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const complete = async () => {
    try {
      await completeTimer();
      toast.success('Session completed.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const stop = async () => {
    try {
      const session = await cancelTimer();
      toast.info(session?.status === 'completed' ? 'Focus session completed.' : 'Session stopped and saved as abandoned.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const reset = async () => {
    try {
      if (timer) await cancelTimer();
      changeMode('focus');
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Focus Timer</h1>
          <p>Work in focused intervals and take intentional breaks.</p>
        </div>
        {timer && (
          <Badge tone={timer.status === 'running' ? 'primary' : 'warning'}>
            {timer.status === 'paused' ? 'Paused' : 'In progress'}
          </Badge>
        )}
      </div>

      <HintBanner
        id="focus-intro"
        title="Stay in flow across pages"
        text="While a timer runs, it stays visible in the top bar as you navigate. You can customize session lengths and break cycles anytime in Settings."
      />

      <div className="hv-focus-page">
        <section className="hv-focus-instrument" aria-label="Focus timer controls">
          {!timer ? (
            <SegmentedTabs
              label="Session mode"
              value={mode}
              onChange={changeMode}
              tabs={MODES.map(([value, label]) => ({ value, label }))}
            />
          ) : (
            <div className="hv-focus-main__mode">
              <span>{modeName(selectedMode)} session</span>
              <Badge tone={timer.status === 'paused' ? 'warning' : 'primary'}>
                {timer.status === 'paused' ? 'Paused' : 'Running'}
              </Badge>
            </div>
          )}

          <div className="hv-focus-clock" role="timer" aria-label={`${formatCountdown(shownSeconds)} remaining`}>
            {formatCountdown(shownSeconds)}
          </div>

          <div className="hv-focus-bar-wrap">
            <ProgressBar
              value={progressPercent}
              size="lg"
              tone={timer?.status === 'paused' ? 'warning' : undefined}
              label="Session progress"
            />
          </div>

          <p className="hv-muted hv-focus-caption">
            {timer?.status === 'paused'
              ? 'Paused — your remaining time is saved.'
              : timer
                ? `${durationLabel(remainingSeconds)} remaining in this session`
                : 'Choose a session mode and duration to begin.'}
          </p>

          {timerError && (
            <div className="hv-focus-error">
              <p className="hv-alert" role="alert">{timerError.message}</p>
              {timer && remainingSeconds === 0 && (
                <Button variant="primary" size="sm" disabled={Boolean(action)} onClick={complete}>
                  Retry saving completion
                </Button>
              )}
              {!timer && (
                <Button size="sm" disabled={Boolean(action)} onClick={() => refreshActive().catch(() => {})}>
                  Refresh timer state
                </Button>
              )}
            </div>
          )}

          <div className="hv-focus-controls">
            {!timer ? (
              <>
                <Button
                  variant="primary"
                  size="lg"
                  icon={Play}
                  disabled={!durationIsValid || Boolean(action)}
                  loading={action === 'start' || timerLoading}
                  onClick={start}
                >
                  Start session
                </Button>
                <Button variant="ghost" icon={RotateCcw} disabled={Boolean(action)} onClick={reset}>
                  Reset
                </Button>
              </>
            ) : (
              <>
                {timer.status === 'running' ? (
                  <Button variant="primary" size="lg" icon={Pause} disabled={Boolean(action)} loading={action === 'pause'} onClick={pause}>
                    Pause
                  </Button>
                ) : (
                  <Button variant="primary" size="lg" icon={Play} disabled={Boolean(action)} loading={action === 'resume'} onClick={resume}>
                    Resume
                  </Button>
                )}
                <Button variant="secondary" size="lg" icon={Check} disabled={Boolean(action)} loading={action === 'complete'} onClick={complete}>
                  Complete
                </Button>
                <Button variant="ghost" icon={Square} disabled={Boolean(action)} loading={action === 'cancel'} onClick={stop}>
                  Stop
                </Button>
                <Button variant="ghost" icon={RotateCcw} disabled={Boolean(action)} onClick={reset}>
                  Reset
                </Button>
              </>
            )}
          </div>

          {!timer && (
            <div className="hv-focus-settings">
              <Field
                label="Duration (minutes)"
                type="number"
                min={1}
                max={maxDuration}
                step={1}
                value={durationMinutes}
                onChange={(event) => setDurationMinutes(event.target.value)}
                required
                error={!durationIsValid ? `Enter a whole number from 1 to ${maxDuration}.` : undefined}
                hint={`Saved default: ${prefs[DURATION_KEYS[mode]]} min`}
              />
            </div>
          )}
        </section>

        <div className="hv-focus-side">
          <Section ruled title="Today">
            {reportError ? (
              <EmptyState
                compact
                icon={AlertTriangle}
                title="Couldn't load focus stats"
                text={reportError.message}
                action={<Button variant="primary" size="sm" onClick={() => loadReports().catch(() => {})}>Try again</Button>}
              />
            ) : !report ? (
              <Skeleton height={86} />
            ) : (
              <div className="hv-focus-daily">
                <strong>{durationLabel(report.focus_seconds)}</strong>
                <span>{report.completed_sessions} completed focus session{report.completed_sessions === 1 ? '' : 's'}</span>
                <ProgressBar value={targetPercent} label="Daily focus target" />
                <span>{durationLabel(report.focus_seconds)} of {durationLabel(report.daily_target_seconds)} daily target</span>
              </div>
            )}
          </Section>

          <Section ruled title="Session cycle" subtitle="Focus sessions before a long break">
            <div className="hv-focus-cycle" role="group" aria-label={`${cycleProgress} of ${prefs.long_break_every} focus sessions completed`}>
              {Array.from({ length: prefs.long_break_every }, (_, index) => (
                <span key={index} className={index < cycleProgress ? 'is-complete' : ''} />
              ))}
            </div>
            <p className="hv-focus-cycle__label">{cycleProgress} of {prefs.long_break_every} sessions</p>
          </Section>
        </div>

        <Section ruled title="Recent sessions" className="hv-focus-history">
          {reportError ? (
            <EmptyState
              compact
              icon={AlertTriangle}
              title="Couldn't load session history"
              text={reportError.message}
              action={<Button variant="primary" size="sm" onClick={() => loadReports().catch(() => {})}>Try again</Button>}
            />
          ) : !sessions ? (
            <Skeleton height={110} />
          ) : sessions.length === 0 ? (
            <p className="hv-muted">Your completed and stopped sessions will appear here.</p>
          ) : (
            <ListRows>
              {sessions.map((session) => (
                <ListRow
                  key={session.id}
                  compact
                  title={session.title || modeName(session.mode)}
                  sub={formatDateTime(session.started_at, { timeZone: profile.user.timezone })}
                  meta={
                    <>
                      <Badge tone={session.status === 'completed' ? 'success' : undefined}>
                        {session.status === 'completed' ? 'Completed' : 'Stopped'}
                      </Badge>
                      <span>{durationLabel(session.actual_seconds)}</span>
                    </>
                  }
                />
              ))}
            </ListRows>
          )}
        </Section>
      </div>
    </>
  );
}
