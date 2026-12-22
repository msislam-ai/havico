import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, Clock3, Flame, Target, TrendingUp } from 'lucide-react';
import { api } from '../services/api';
import Button from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { formatDate } from '../utils/dateTime';
import './Productivity.css';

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

function StatCard({ icon: Icon, label, value, detail }) {
  return (
    <Card className="hv-productivity-stat">
      <CardBody>
        <div className="hv-productivity-stat__icon"><Icon size={18} aria-hidden /></div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </CardBody>
    </Card>
  );
}

export default function Productivity() {
  const [period, setPeriod] = useState('week');
  const [date, setDate] = useState(today);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await api.get(`/productivity?period=${period}&date=${date}`));
      setError(null);
    } catch (loadError) {
      setError(loadError);
    } finally {
      setLoading(false);
    }
  }, [period, date]);

  useEffect(() => { load(); }, [load]);

  const daily = report?.daily || [];
  const maxFocus = useMemo(() => Math.max(1, ...daily.map((row) => Number(row.focus_actual_seconds) || 0)), [daily]);
  const maxStudy = useMemo(() => Math.max(1, ...daily.map((row) => Number(row.study_actual_seconds) || 0)), [daily]);
  const summary = report?.summary;
  const completionRate = summary?.tasks_due
    ? Math.round((summary.tasks_completed_when_due / summary.tasks_due) * 100)
    : 0;

  return (
    <div className="hv-productivity">
      <div className="hv-page-head">
        <div>
          <h1>Productivity analytics</h1>
          <p>Review your recorded activity, study time, habits and active work.</p>
        </div>
      </div>

      <div className="hv-productivity__filters">
        <Field label="Report period" as="select" value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option>
        </Field>
        <Field label="Choose date" type="date" max={today()} value={date} onChange={(event) => setDate(event.target.value)} />
        {report && <span>Dates shown in {report.timezone}.</span>}
      </div>

      {error ? (
        <Card><EmptyState icon={AlertTriangle} title="Couldn't load your productivity report" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} /></Card>
      ) : loading || !summary ? (
        <div className="hv-productivity__stats" aria-busy="true">{[0, 1, 2, 3].map((item) => <Card key={item}><CardBody><Skeleton height={115} /></CardBody></Card>)}</div>
      ) : (
        <>
          <div className="hv-productivity__stats">
            <StatCard icon={CheckCircle2} label="Tasks completed" value={summary.tasks_completed} detail={`${summary.tasks_completed_when_due} of ${summary.tasks_due} due tasks marked complete`} />
            <StatCard icon={Clock3} label="Focus time" value={duration(summary.focus_actual_seconds)} detail={`${duration(summary.focus_planned_seconds)} planned in completed sessions`} />
            <StatCard icon={BookOpen} label="Study time" value={duration(summary.study_actual_seconds)} detail={`${summary.study_planned_minutes} min in study plans`} />
            <StatCard icon={Flame} label="Habit consistency" value={`${summary.habit_consistency_percent}%`} detail={`${summary.habit_completed} completed / ${summary.habit_expected} expected check-ins`} />
          </div>

          <div className="hv-productivity__grid">
            <Card>
              <CardHeader><div><h2>Daily activity</h2><p className="hv-muted">{report.from} to {report.to}</p></div></CardHeader>
              <CardBody>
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
                <div className="hv-productivity__legend"><span><i className="is-focus" /> Focus</span><span><i className="is-study" /> Study (included in focus)</span></div>
              </CardBody>
            </Card>

            <div className="hv-productivity__side">
              <Card>
                <CardHeader><h2>Planned vs actual</h2></CardHeader>
                <CardBody>
                  <div className="hv-productivity-compare">
                    <div><strong>Focus sessions</strong><span>Planned <b>{duration(summary.focus_planned_seconds)}</b></span><span>Actual <b>{duration(summary.focus_actual_seconds)}</b></span></div>
                    <div><strong>Study plans</strong><span>Planned <b>{summary.study_planned_minutes}m</b></span><span>Actual <b>{duration(summary.study_actual_seconds)}</b></span></div>
                    <p className="hv-muted">Study time is part of total focus time; it is not added twice.</p>
                  </div>
                </CardBody>
              </Card>
              <Card>
                <CardHeader><h2>Active work</h2></CardHeader>
                <CardBody>
                  <div className="hv-productivity-progress">
                    <div><Target size={17} aria-hidden /><span>Projects</span><strong>{summary.active_projects}</strong></div>
                    <div className="hv-productivity-progress__bar" role="progressbar" aria-label="Average project progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={summary.project_progress_percent}><span style={{ width: `${summary.project_progress_percent}%` }} /></div>
                    <small>{summary.project_progress_percent}% average progress</small>
                    <div><TrendingUp size={17} aria-hidden /><span>Goals</span><strong>{summary.active_goals}</strong></div>
                    <div className="hv-productivity-progress__bar" role="progressbar" aria-label="Average goal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={summary.goal_progress_percent}><span style={{ width: `${summary.goal_progress_percent}%` }} /></div>
                    <small>{summary.goal_progress_percent}% average progress</small>
                    <div className="hv-productivity-progress__tasks">{completionRate}% of due tasks are currently marked complete</div>
                  </div>
                </CardBody>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
