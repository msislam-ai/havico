import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, Flag, Plus, Target } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';
import { formatTaskDate } from '../../utils/taskDates';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import GoalFormModal from './GoalFormModal';

export default function GoalsWidget() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get('/goals/widget'));
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveGoal = async (goal) => {
    setSaving(true);
    try {
      await api.post('/goals', goal);
      toast.success('Goal created.');
      setFormOpen(false);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card className="hv-widget hv-goals-widget">
        <CardHeader>
          <h3 className="hv-widget__title">Goals</h3>
          <Button variant="ghost" size="sm" icon={Plus} onClick={() => setFormOpen(true)}>Quick add</Button>
        </CardHeader>
        <CardBody>
          {error ? (
            <EmptyState icon={Target} title="Couldn't load goals" text={error.message} action={<Button size="sm" onClick={load}>Try again</Button>} />
          ) : !data ? (
            <div aria-busy="true"><Skeleton height={150} /></div>
          ) : (
            <>
              <div className="hv-goals-widget__summary">
                <span><strong>{data.active_count}</strong> active goals</span>
                <span>{data.overall_progress}% average progress</span>
                <div className="hv-task-progress" role="progressbar" aria-label="Average active goal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.overall_progress}>
                  <span style={{ width: `${data.overall_progress}%` }} />
                </div>
              </div>

              {data.active_goals.length ? (
                <ul className="hv-goals-widget__list">
                  {data.active_goals.slice(0, 3).map((goal) => (
                    <li key={goal.id}>
                      <Link to={`/goals/${goal.id}`}><span>{goal.title}</span><strong>{goal.progress_percent}%</strong></Link>
                      <div className="hv-task-progress" role="progressbar" aria-label={`${goal.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={goal.progress_percent}>
                        <span style={{ width: `${goal.progress_percent}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-goals-widget__empty">No active goals yet. Add one to start tracking.</p>
              )}

              {data.overdue_goals.length > 0 && (
                <section className="hv-goals-widget__section is-overdue">
                  <strong><AlertTriangle size={14} aria-hidden /> Overdue goals</strong>
                  {data.overdue_goals.slice(0, 3).map((goal) => (
                    <Link key={goal.id} to={`/goals/${goal.id}`}><span>{goal.title}</span><time>{formatTaskDate(goal.deadline)}</time></Link>
                  ))}
                </section>
              )}

              {data.upcoming_milestones.length > 0 && (
                <section className="hv-goals-widget__section">
                  <strong><CalendarDays size={14} aria-hidden /> Upcoming milestones</strong>
                  {data.upcoming_milestones.slice(0, 3).map((milestone) => (
                    <Link key={milestone.id} to={`/goals/${milestone.goal_id}`}>
                      <span>{milestone.goal_title}: {milestone.title}</span><time>{formatTaskDate(milestone.due_date)}</time>
                    </Link>
                  ))}
                </section>
              )}

              {data.recently_completed.length > 0 && (
                <section className="hv-goals-widget__section">
                  <strong><Flag size={14} aria-hidden /> Recently completed</strong>
                  {data.recently_completed.slice(0, 2).map((goal) => (
                    <Link key={goal.id} to={`/goals/${goal.id}`}><span>{goal.title}</span><Badge tone="success">Complete</Badge></Link>
                  ))}
                </section>
              )}

              <div className="hv-goals-widget__footer"><Link to="/goals">View all goals <span aria-hidden>→</span></Link></div>
            </>
          )}
        </CardBody>
      </Card>
      <GoalFormModal open={formOpen} onClose={() => setFormOpen(false)} onSave={saveGoal} saving={saving} />
    </>
  );
}
