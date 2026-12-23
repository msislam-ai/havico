import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { api, subscribeDataChange } from '../../services/api';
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

export default function DailyProgressWidget() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    const [tasksRes, habitsRes, focusRes] = await Promise.allSettled([
      api.get('/tasks/stats'),
      api.get('/habits/today'),
      api.get('/focus-sessions/stats'),
    ]);

    setData({
      tasks: tasksRes.status === 'fulfilled' ? tasksRes.value : null,
      habits: habitsRes.status === 'fulfilled' ? habitsRes.value : null,
      focus: focusRes.status === 'fulfilled' ? focusRes.value : null,
      allFailed:
        tasksRes.status === 'rejected' &&
        habitsRes.status === 'rejected' &&
        focusRes.status === 'rejected',
    });
    if (!silent) setLoading(false);
  }, []);

  useEffect(() => {
    load();
    return subscribeDataChange(['/tasks', '/habits', '/focus-sessions', '/focus'], () => {
      load({ silent: true });
    });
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
        <Button size="sm" onClick={load}>Try again</Button>
      </div>
    );
  }

  const tasksToday = data?.tasks?.today;
  const overdue = Number(data?.tasks?.overdue || 0);
  const taskPct = tasksToday?.total ? Math.round((tasksToday.completed / tasksToday.total) * 100) : 0;

  const habitsToday = data?.habits;
  const habitPct = Number(habitsToday?.completion_percentage || 0);

  const focusSeconds = Number(data?.focus?.focus_seconds || 0);
  const focusTarget = Number(data?.focus?.daily_target_seconds || 0);
  const focusPct = focusTarget ? Math.min(100, Math.round((focusSeconds / focusTarget) * 100)) : 0;
  const sessions = Number(data?.focus?.completed_sessions || 0);

  return (
    <div className="hv-dash__summary">
      <MetricStrip label="Today's progress">
        <Metric
          label={
            <Link to="/tasks" className="hv-daily-metric__link">
              Tasks today <ArrowUpRight size={12} aria-hidden />
            </Link>
          }
          value={tasksToday ? `${tasksToday.completed} / ${tasksToday.total}` : '—'}
          tone={overdue > 0 ? 'warning' : undefined}
          sub={
            tasksToday ? (
              <>
                {overdue > 0 ? `${overdue} overdue` : `${tasksToday.remaining} remaining`}
                {tasksToday.total > 0 && (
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
          value={habitsToday ? `${habitsToday.completed} / ${habitsToday.total}` : '—'}
          tone={habitsToday?.total > 0 && habitPct === 100 ? 'success' : undefined}
          sub={
            habitsToday ? (
              <>
                {habitsToday.total > 0 ? `${habitPct}% consistent today` : 'No habits scheduled'}
                {habitsToday.total > 0 && (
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
          value={data?.focus ? formatFocusDuration(focusSeconds) : '—'}
          sub={
            data?.focus ? (
              <>
                {focusTarget > 0 ? `of ${formatFocusDuration(focusTarget)} target` : 'No daily target set'}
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
          value={data?.focus ? sessions : '—'}
          sub={
            data?.focus
              ? sessions === 0
                ? 'Start a session to begin'
                : `completed today`
              : 'Unavailable'
          }
        />
      </MetricStrip>
    </div>
  );
}
