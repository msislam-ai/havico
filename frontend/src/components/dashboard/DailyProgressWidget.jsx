import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { Metric, MetricStrip } from '../ui/MetricStrip';
import { ProgressBar } from '../ui/Progress';
import Skeleton from '../ui/Skeleton';
import Button from '../ui/Button';

function formatFocusDuration(seconds) {
  const mins = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
}

function formatDelta(value, suffix = '') {
  const n = Math.round(Number(value) || 0);
  if (!n) return null;
  return `${n > 0 ? '+' : ''}${n}${suffix} vs yesterday`;
}

export default function DailyProgressWidget() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    try {
      const [overview, rewards] = await Promise.all([
        api.get('/dashboard/overview'),
        api.get('/rewards/overview').catch(() => null),
      ]);
      if (requestId !== requestIdRef.current) return;
      setData({ overview, rewards, allFailed: false });
    } catch {
      if (requestId !== requestIdRef.current) return;
      setData((prev) => (silent && prev && !prev.allFailed ? prev : { overview: null, allFailed: true }));
    } finally {
      if (requestId === requestIdRef.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(
      [
        '/tasks',
        '/habits',
        '/focus-sessions',
        '/focus',
        '/goals',
        '/projects',
        '/events',
        '/exams',
        '/dashboard',
        '/rewards',
        '/recovery',
        '/users/me/preferences',
        '/users/me',
      ],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  if (loading) {
    return (
      <div className="hv-dash__summary" aria-busy="true">
        <MetricStrip label="Daily progress loading">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="hv-metric">
              <Skeleton width="45%" height={11} />
              <Skeleton width="60%" height={24} style={{ marginTop: 6 }} />
              <Skeleton width="80%" height={6} style={{ marginTop: 8 }} />
            </div>
          ))}
        </MetricStrip>
      </div>
    );
  }

  if (data?.allFailed) {
    return (
      <div className="hv-alert hv-w-error" role="status">
        <span>Couldn&apos;t load today&apos;s summary.</span>
        <Button size="sm" onClick={() => load()}>Try again</Button>
      </div>
    );
  }

  const dp = data?.overview?.daily_progress;
  const op = data?.overview?.overall_progress;
  const habitsOverview = data?.overview?.habits_overview;

  const tasksTotal = Number(dp?.tasks_today_total || 0);
  const tasksDone = Number(dp?.tasks_today_completed || 0);
  const tasksRemaining = Number(dp?.tasks_today_remaining || 0);
  const overdue = Number(dp?.tasks_overdue || 0);
  const taskPct = tasksTotal ? Math.round((tasksDone / tasksTotal) * 100) : 0;

  const habitsTotal = Number(habitsOverview?.total || 0);
  const habitsDone = Number(habitsOverview?.completed || 0);
  const habitsMissed = Number(habitsOverview?.missed_count || 0);
  const habitPct = Number(habitsOverview?.completion_percentage || 0);
  const weekHabitConsistency = Number(op?.week?.habit_consistency_percent || 0);

  const focusSeconds = Number(dp?.focus_actual_seconds || 0);
  const focusTarget = Number(dp?.daily_target_seconds || dp?.focus_planned_seconds || 0);
  const focusPct = focusTarget ? Math.min(100, Math.round((focusSeconds / focusTarget) * 100)) : 0;
  const sessions = Number(dp?.focus_sessions_completed || 0);
  const weekFocusSeconds = Number(op?.week?.focus_actual_seconds || 0);
  const score = Number(dp?.productivity_score || 0);
  const scoreDelta = dp?.deltas ? formatDelta(dp.deltas.score_delta, ' pts') : null;
  const weekAvgProgress = Number(op?.week?.avg_progress_percent || 0);
  const weekActiveDays = Number(op?.week?.days_active || 0);
  const rewardProfile = data?.rewards?.profile;
  const rewardSummary = data?.rewards?.summary;

  return (
    <div className="hv-dash__summary">
      <MetricStrip label="Today's progress">
        <Metric
          label={
            <Link to="/tasks" className="hv-daily-metric__link">
              Tasks today <ArrowUpRight size={12} aria-hidden />
            </Link>
          }
          value={dp ? `${tasksDone} / ${tasksTotal}` : '—'}
          tone={overdue > 0 ? 'warning' : undefined}
          sub={
            dp ? (
              <>
                {overdue > 0 ? `${overdue} overdue` : `${tasksRemaining} remaining`}
                {weekActiveDays > 1 ? ` · 7d ${weekAvgProgress}% avg` : ''}
                {tasksTotal > 0 && (
                  <div className="hv-daily-metric__bar">
                    <ProgressBar value={taskPct} size="sm" label="Tasks completed today" />
                  </div>
                )}
              </>
            ) : (
              'Unavailable'
            )
          }
        />

        <Metric
          label={
            <Link to="/habits" className="hv-daily-metric__link">
              Habits today <ArrowUpRight size={12} aria-hidden />
            </Link>
          }
          value={habitsOverview ? `${habitsDone} / ${habitsTotal}` : '—'}
          tone={habitsTotal > 0 && habitPct === 100 ? 'success' : habitsMissed > 0 ? 'warning' : undefined}
          sub={
            habitsOverview ? (
              <>
                {habitsTotal > 0
                  ? habitsMissed > 0
                    ? `${habitsMissed} missed · ${habitPct}% today`
                    : `${habitPct}% today${weekHabitConsistency > 0 ? ` · 7d ${weekHabitConsistency}%` : ''}`
                  : 'No habits scheduled'}
                {habitsTotal > 0 && (
                  <div className="hv-daily-metric__bar">
                    <ProgressBar value={habitPct} size="sm" tone="success" label="Habits completed today" />
                  </div>
                )}
              </>
            ) : (
              'Unavailable'
            )
          }
        />

        <Metric
          label={
            <Link to="/focus" className="hv-daily-metric__link">
              Focus time <ArrowUpRight size={12} aria-hidden />
            </Link>
          }
          value={dp ? formatFocusDuration(focusSeconds) : '—'}
          sub={
            dp ? (
              <>
                {focusTarget > 0
                  ? `of ${formatFocusDuration(focusTarget)} target${weekFocusSeconds > focusSeconds ? ` · 7d ${formatFocusDuration(weekFocusSeconds)}` : ''}`
                  : 'No daily target set'}
                {focusTarget > 0 && (
                  <div className="hv-daily-metric__bar">
                    <ProgressBar value={focusPct} size="sm" label="Daily focus target progress" />
                  </div>
                )}
              </>
            ) : (
              'Unavailable'
            )
          }
        />

        <Metric
          label={
            <Link to="/focus" className="hv-daily-metric__link">
              Focus sessions <ArrowUpRight size={12} aria-hidden />
            </Link>
          }
          value={dp ? sessions : '—'}
          sub={
            dp
              ? score > 0
                ? `${score}% score${scoreDelta ? ` · ${scoreDelta}` : ''}`
                : sessions === 0
                  ? 'Start a session to begin'
                  : 'completed today'
              : 'Unavailable'
          }
        />
      </MetricStrip>
      {rewardProfile && (
        <div className="hv-w-footer" style={{ marginTop: 8 }}>
          <span className="hv-w-meta">
            Level {rewardProfile.level} · {rewardProfile.total_xp} XP ({rewardProfile.progress_percent}% to Lv {rewardProfile.level + 1})
            {rewardSummary ? ` · ${rewardSummary.unlocked_count}/${rewardSummary.total_count} awards` : ''}
          </span>
          <Link to="/achievements" className="hv-w-link">
            Achievements <ArrowUpRight size={13} aria-hidden />
          </Link>
        </div>
      )}
    </div>
  );
}
