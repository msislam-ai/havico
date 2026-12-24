import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Target, TrendingUp } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../services/api';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import { MetricStrip } from '../components/ui/MetricStrip';
import { ProgressBar } from '../components/ui/Progress';
import Section from '../components/ui/Section';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import Skeleton from '../components/ui/Skeleton';
import { formatDate } from '../utils/dateTime';
import './Productivity.css';

const PERIOD_TABS = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
];

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function duration(seconds) {
  const totalMinutes = Math.round((Number(seconds) || 0) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function dateLabel(date, period) {
  return formatDate(date, { dateStyle: period === 'month' ? 'medium' : 'full' });
}

export default function Productivity() {
  const [period, setPeriod] = useState('week');
  const [date, setDate] = useState(today);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    try {
      const next = await api.get(`/productivity?period=${period}&date=${date}`);
      if (requestId !== requestIdRef.current) return;
      setReport(next);
      setError(null);
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(loadError);
    } finally {
      if (requestId === requestIdRef.current && !silent) setLoading(false);
    }
  }, [period, date]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const stopData = subscribeDataChange(
      ['/tasks', '/habits', '/focus-sessions', '/study', '/projects', '/goals', '/users/me/preferences'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const daily = report?.daily || [];
  const maxFocus = useMemo(() => Math.max(1, ...daily.map((row) => Number(row.focus_actual_seconds) || 0)), [daily]);
  const maxStudy = useMemo(() => Math.max(1, ...daily.map((row) => Number(row.study_actual_seconds) || 0)), [daily]);
  const summary = report?.summary;
  const completionRate = summary?.tasks_due
    ? Math.round((summary.tasks_completed_when_due / summary.tasks_due) * 100)
    : 0;

  const metrics = summary ? [
    {
      label: 'Tasks completed',
      value: summary.tasks_completed,
      sub: `${summary.tasks_completed_when_due} of ${summary.tasks_due} due marked complete`,
    },
    {
      label: 'Focus time',
      value: duration(summary.focus_actual_seconds),
      sub: `${duration(summary.focus_planned_seconds)} planned`,
      help: 'Total completed focus timer duration, including timed study sessions.',
    },
    {
      label: 'Study time',
      value: duration(summary.study_actual_seconds),
      sub: `${summary.study_planned_minutes} min in study plans`,
      help: 'Included within total focus time above — never counted twice.',
    },
    {
      label: 'Habit consistency',
      value: `${summary.habit_consistency_percent}%`,
      sub: `${summary.habit_completed} / ${summary.habit_expected} expected check-ins`,
      help: 'Calculated only from scheduled habit days in this period; rest days are excluded.',
    },
  ] : [];

  return (
    <div className="hv-productivity">
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Productivity analytics</h1>
          <p>Review your recorded activity, study time, habits and active work.</p>
        </div>
      </div>

      <div className="hv-productivity__toolbar">
        <div className="hv-productivity__controls">
          <SegmentedTabs
            tabs={PERIOD_TABS}
            value={period}
            onChange={setPeriod}
            label="Report period"
          />
          <Field
            className="hv-productivity__date-field"
            label="Anchor date"
            type="date"
            max={today()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        {report && <span className="hv-productivity__tz">Dates shown in {report.timezone}</span>}
      </div>

      {error ? (
        <div className="hv-productivity__error">
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load your productivity report"
            text={error.message}
            action={<Button variant="primary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : loading || !summary ? (
        <div className="hv-productivity__loading" aria-busy="true">
          <Skeleton height={88} />
          <Skeleton height={300} />
        </div>
      ) : (
        <>
          <MetricStrip items={metrics} label="Productivity summary" />

          <div className="hv-productivity__grid">
            <Section title="Daily activity" subtitle={`${report.from} to ${report.to}`} ruled>
              <div className="hv-productivity-chart" role="list" aria-label="Daily focus and study duration">
                {daily.map((row) => (
                  <div className="hv-productivity-chart__row" key={row.date} role="listitem">
                    <time dateTime={row.date}>{dateLabel(row.date, period)}</time>
                    <div className="hv-productivity-chart__lanes">
                      <div className="hv-productivity-chart__lane" aria-label={`Focus ${duration(row.focus_actual_seconds)}`}>
                        <span className="is-focus" style={{ width: `${Math.min(100, row.focus_actual_seconds * 100 / maxFocus)}%` }} />
                      </div>
                      <small>Focus {duration(row.focus_actual_seconds)}</small>
                      <div className="hv-productivity-chart__lane" aria-label={`Study ${duration(row.study_actual_seconds)}`}>
                        <span className="is-study" style={{ width: `${Math.min(100, row.study_actual_seconds * 100 / maxStudy)}%` }} />
                      </div>
                      <small>Study {duration(row.study_actual_seconds)}</small>
                    </div>
                    <span className="hv-productivity-chart__tasks">{row.tasks_completed} tasks</span>
                  </div>
                ))}
              </div>
              <div className="hv-productivity__legend">
                <span><i className="is-focus" /> Focus</span>
                <span><i className="is-study" /> Study (included in focus)</span>
              </div>
            </Section>

            <div className="hv-productivity__side">
              <Section title="Planned vs actual" ruled>
                <div className="hv-productivity-compare">
                  <div className="hv-productivity-compare__group">
                    <strong>Focus sessions</strong>
                    <span>Planned <b>{duration(summary.focus_planned_seconds)}</b></span>
                    <span>Actual <b>{duration(summary.focus_actual_seconds)}</b></span>
                  </div>
                  <div className="hv-productivity-compare__group">
                    <strong>Study plans</strong>
                    <span>Planned <b>{summary.study_planned_minutes}m</b></span>
                    <span>Actual <b>{duration(summary.study_actual_seconds)}</b></span>
                  </div>
                  <p className="hv-muted">Study time is part of total focus time; it is not added twice.</p>
                </div>
              </Section>

              <Section title="Active work" ruled>
                <div className="hv-productivity-progress">
                  <div className="hv-productivity-progress__item">
                    <div className="hv-productivity-progress__head">
                      <Target size={16} aria-hidden />
                      <span>Projects</span>
                      <strong>{summary.active_projects}</strong>
                    </div>
                    <ProgressBar value={summary.project_progress_percent} max={100} label="Average project progress" />
                    <small>{summary.project_progress_percent}% average progress</small>
                  </div>

                  <div className="hv-productivity-progress__item">
                    <div className="hv-productivity-progress__head">
                      <TrendingUp size={16} aria-hidden />
                      <span>Goals</span>
                      <strong>{summary.active_goals}</strong>
                    </div>
                    <ProgressBar value={summary.goal_progress_percent} max={100} label="Average goal progress" />
                    <small>{summary.goal_progress_percent}% average progress</small>
                  </div>

                  <div className="hv-productivity-progress__tasks">
                    {completionRate}% of due tasks are currently marked complete
                  </div>
                </div>
              </Section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
