import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CheckSquare, Plus } from 'lucide-react';
import { api, subscribeDataChange } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import { ProgressBar } from '../ui/Progress';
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
  const { profile } = useAuth();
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
    return subscribeDataChange(['/tasks'], load);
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
      <Section
        ruled
        title="Today's tasks"
        subtitle={
          stats
            ? `${stats.today.completed} of ${stats.today.total} done · ${stats.today.remaining} remaining`
            : undefined
        }
        actions={
          <Button size="sm" variant="secondary" icon={Plus} onClick={() => setFormOpen(true)}>
            Add task
          </Button>
        }
      >
        {error ? (
          <EmptyState
            compact
            icon={AlertTriangle}
            title="Couldn't load tasks"
            text={error.message}
            action={<Button variant="primary" size="sm" onClick={load}>Try again</Button>}
          />
        ) : !stats ? (
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton height={8} />
            <Skeleton height={28} />
            <Skeleton height={28} />
          </div>
        ) : (
          <>
            {stats.today.total > 0 && (
              <ProgressBar value={todayProgress} label="Today's task completion" />
            )}

            {stats.today.tasks.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {stats.today.tasks.slice(0, 5).map((task) => (
                  <ListRow
                    key={task.id}
                    as="li"
                    compact
                    done={task.status === 'completed'}
                    title={task.title}
                    meta={
                      <Badge tone={task.status === 'completed' ? 'success' : task.status === 'in_progress' ? 'primary' : undefined}>
                        {statusLabel(task.status)}
                      </Badge>
                    }
                  />
                ))}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={CheckSquare}
                title="Clear schedule today"
                text="Add a task due today to keep your focus sharp."
                action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setFormOpen(true)}>Add task</Button>}
              />
            )}

            {stats.upcoming_deadlines.length > 0 && (
              <>
                <div className="hv-w-subhead">Upcoming deadlines</div>
                <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {stats.upcoming_deadlines.slice(0, 3).map((task) => (
                    <ListRow
                      key={task.id}
                      as="li"
                      compact
                      title={task.title}
                      meta={<time dateTime={task.due_date}>{formatTaskDate(task.due_date)}</time>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            <div className="hv-w-footer">
              <span className={stats.overdue > 0 ? 'hv-w-overdue hv-w-meta' : 'hv-w-meta'}>
                {stats.overdue} overdue
              </span>
              <Link to="/tasks" className="hv-w-link">
                View all tasks <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </>
        )}
      </Section>
      <TaskFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSave={createTask}
        saving={saving}
        timeZone={profile?.user?.timezone}
      />
    </>
  );
}
