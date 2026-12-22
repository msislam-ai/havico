import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Plus } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';
import TaskFormModal from './TaskFormModal';
import { formatTaskDate } from '../../utils/taskDates';

function statusLabel(status) {
  return {
    pending: 'Pending',
    in_progress: 'In progress',
    in_review: 'In review',
    completed: 'Completed',
  }[status] || status;
}

export default function TaskWidget() {
  const toast = useToast();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setStats(await api.get('/tasks/stats'));
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createTask = async (data) => {
    setSaving(true);
    try {
      await api.post('/tasks', data);
      setFormOpen(false);
      toast.success('Task created.');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const todayProgress = stats?.today.total
    ? Math.round((stats.today.completed / stats.today.total) * 100)
    : 0;

  return (
    <>
      <Card className="hv-widget hv-task-widget">
        <CardHeader>
          <h3 className="hv-widget__title">Today's tasks</h3>
          <Button size="sm" icon={Plus} onClick={() => setFormOpen(true)}>Add task</Button>
        </CardHeader>
        <CardBody>
          {error ? (
            <EmptyState
              icon={AlertTriangle}
              title="Couldn't load tasks"
              text={error.message}
              action={<Button variant="primary" onClick={load}>Try again</Button>}
            />
          ) : !stats ? (
            <div aria-busy="true">
              <Skeleton height={18} />
              <Skeleton height={12} style={{ marginTop: 12 }} />
            </div>
          ) : (
            <>
              <div className="hv-task-widget__metrics" role="group" aria-label="Today's task progress">
                <div><strong>{stats.today.total}</strong><span>Today</span></div>
                <div><strong>{stats.today.completed}</strong><span>Completed</span></div>
                <div><strong>{stats.today.remaining}</strong><span>Remaining</span></div>
              </div>
              <div
                className="hv-task-progress"
                role="progressbar"
                aria-label="Today's task completion"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={todayProgress}
              >
                <span style={{ width: `${todayProgress}%` }} />
              </div>
              {stats.today.tasks.length ? (
                <ul className="hv-task-widget__list">
                  {stats.today.tasks.slice(0, 4).map((task) => (
                    <li key={task.id}>
                      <span className={task.status === 'completed' ? 'is-completed' : ''}>{task.title}</span>
                      <Badge tone={task.status === 'completed' ? 'success' : undefined}>{statusLabel(task.status)}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-muted hv-task-widget__empty">No tasks due today. Add one to get started.</p>
              )}
              {stats.upcoming_deadlines.length > 0 && (
                <div className="hv-task-widget__deadlines">
                  <strong>Upcoming deadlines</strong>
                  <ul>
                    {stats.upcoming_deadlines.slice(0, 3).map((task) => (
                      <li key={task.id}>
                        <span>{task.title}</span>
                        <time dateTime={task.due_date}>{formatTaskDate(task.due_date)}</time>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="hv-task-widget__footer">
                <span className="hv-muted">{stats.overdue} overdue</span>
                <Link to="/tasks">View all tasks <ArrowRight size={14} aria-hidden /></Link>
              </div>
            </>
          )}
        </CardBody>
      </Card>
      <TaskFormModal open={formOpen} onClose={() => setFormOpen(false)} onSave={createTask} saving={saving} />
    </>
  );
}
