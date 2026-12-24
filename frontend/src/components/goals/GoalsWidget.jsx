import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CalendarDays, Flag, Plus, Target } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { formatTaskDate } from '../../utils/taskDates';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import { ProgressBar, ProgressRing } from '../ui/Progress';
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
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/goals/widget');
      if (requestId !== requestIdRef.current) return;
      setData(next);
      setError(null);
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(loadError);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(['/goals', '/dashboard', '/users/me'], () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const saveGoal = async (goal) => {
    setSaving(true);
    try {
      await api.post('/goals', goal);
      toast.success('Goal created.');
      setFormOpen(false);
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Section
        ruled
        title="Goals"
        subtitle={data ? `${data.active_count} active · ${data.overall_progress}% average progress` : undefined}
        actions={
          <Button variant="ghost" size="sm" icon={Plus} onClick={() => setFormOpen(true)}>
            Add
          </Button>
        }
      >
        {error ? (
          <EmptyState
            compact
            icon={Target}
            title="Couldn't load goals"
            text={error.message}
            action={<Button size="sm" onClick={() => load()}>Try again</Button>}
          />
        ) : !data ? (
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton height={8} />
            <Skeleton height={34} />
          </div>
        ) : (
          <>
            {data.active_count > 0 && (
              <ProgressBar value={data.overall_progress} label="Average active goal progress" />
            )}

            {data.active_goals.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {(() => {
                  const overdueIds = new Set((data.overdue_goals || []).slice(0, 2).map((goal) => goal.id));
                  const filtered = data.active_goals.filter((goal) => !overdueIds.has(goal.id));
                  const shown = filtered.length > 0 ? filtered : data.active_goals;
                  return shown.slice(0, 3).map((goal) => (
                    <ListRow
                      key={goal.id}
                      as="li"
                      compact
                      control={
                        <ProgressRing
                          value={goal.progress_percent}
                          size={36}
                          stroke={3.5}
                          label={`${goal.title} progress`}
                        />
                      }
                      title={
                        <Link to={`/goals/${goal.id}`} className="hv-w-row-link">
                          {goal.title}
                        </Link>
                      }
                      meta={goal.deadline ? <time dateTime={goal.deadline}>{formatTaskDate(goal.deadline)}</time> : undefined}
                    />
                  ));
                })()}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={Target}
                title="No active goals"
                text="Set a milestone-based goal to track long-term progress."
                action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setFormOpen(true)}>Add goal</Button>}
              />
            )}

            {data.overdue_goals.length > 0 && (
              <>
                <div className="hv-w-subhead hv-w-overdue">
                  <AlertTriangle size={13} aria-hidden /> Overdue goals
                </div>
                <ListRows>
                  {data.overdue_goals.slice(0, 2).map((goal) => (
                    <ListRow
                      key={goal.id}
                      compact
                      title={
                        <Link to={`/goals/${goal.id}`} className="hv-w-row-link">
                          {goal.title}
                        </Link>
                      }
                      meta={<time className="hv-w-overdue">{formatTaskDate(goal.deadline)}</time>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            {data.upcoming_milestones.length > 0 && (
              <>
                <div className="hv-w-subhead">
                  <CalendarDays size={13} aria-hidden /> Upcoming milestones
                </div>
                <ListRows>
                  {data.upcoming_milestones.slice(0, 3).map((milestone) => (
                    <ListRow
                      key={milestone.id}
                      compact
                      title={
                        <Link to={`/goals/${milestone.goal_id}`} className="hv-w-row-link">
                          {milestone.goal_title}: {milestone.title}
                        </Link>
                      }
                      meta={<time>{formatTaskDate(milestone.due_date)}</time>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            {data.recently_completed.length > 0 && (
              <>
                <div className="hv-w-subhead">
                  <Flag size={13} aria-hidden /> Recently completed
                </div>
                <ListRows>
                  {data.recently_completed.slice(0, 2).map((goal) => (
                    <ListRow
                      key={goal.id}
                      compact
                      title={
                        <Link to={`/goals/${goal.id}`} className="hv-w-row-link">
                          {goal.title}
                        </Link>
                      }
                      meta={<Badge tone="success">Complete</Badge>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            <div className="hv-w-footer">
              <span />
              <Link to="/goals" className="hv-w-link">
                View all goals <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </>
        )}
      </Section>
      <GoalFormModal open={formOpen} onClose={() => setFormOpen(false)} onSave={saveGoal} saving={saving} />
    </>
  );
}
