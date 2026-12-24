import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, CheckSquare, Plus } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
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
import { notifyRewards } from '../../utils/rewardToast';

function statusLabel(status) {
  return {
    pending: 'Pending',
    in_progress: 'In progress',
    in_review: 'In review',
    completed: 'Completed',
  }[status] || status;
}

function activityLabel(entry) {
  if (entry.action === 'completed') return 'Completed';
  if (entry.action === 'created') return `New ${entry.kind}`;
  return 'Updated';
}

export default function TaskWidget() {
  const { profile } = useAuth();
  const toast = useToast();
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/dashboard/overview');
      if (requestId !== requestIdRef.current) return;
      setOverview(next);
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(
      ['/tasks', '/habits', '/goals', '/projects', '/events', '/exams', '/focus-sessions', '/dashboard', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const createTask = async (data) => {
    setSaving(true);
    try {
      await api.post('/tasks', data);
      setFormOpen(false);
      toast.success('Task created.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleTask = async (item) => {
    const nextStatus = item.status === 'completed' ? 'pending' : 'completed';
    setBusyId(item.id);
    try {
      const res = await api.patch(`/tasks/${item.id}/status`, { status: nextStatus });
      if (nextStatus === 'completed') notifyRewards(toast, res?.rewards);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const dp = overview?.daily_progress;
  const tasksTotal = Number(dp?.tasks_today_total || 0);
  const tasksDone = Number(dp?.tasks_today_completed || 0);
  const tasksRemaining = Number(dp?.tasks_today_remaining || 0);
  const overdueCount = Number(overview?.counts?.tasks_overdue || dp?.tasks_overdue || 0);
  const todayProgress = tasksTotal ? Math.round((tasksDone / tasksTotal) * 100) : 0;

  const importantItems = (overview?.important_today || []).slice(0, 5);
  const shownKeys = new Set(importantItems.map((item) => item.key));
  const attentionItems = (overview?.needs_attention || [])
    .filter((item) => !shownKeys.has(item.key))
    .slice(0, 3);
  for (const item of attentionItems) shownKeys.add(item.key);

  const upcomingItems = (overview?.upcoming || [])
    .filter((item) => !shownKeys.has(item.key) && ['task', 'exam', 'goal', 'project'].includes(item.kind))
    .slice(0, 3);

  const recentActivity = (overview?.recent_activity || []).slice(0, 4);

  return (
    <>
      <Section
        ruled
        title="Today's tasks"
        subtitle={
          overview
            ? `${tasksDone} of ${tasksTotal} done · ${tasksRemaining} remaining`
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
            action={<Button variant="primary" size="sm" onClick={() => load()}>Try again</Button>}
          />
        ) : !overview ? (
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton height={8} />
            <Skeleton height={28} />
            <Skeleton height={28} />
          </div>
        ) : (
          <>
            {tasksTotal > 0 && (
              <ProgressBar value={todayProgress} label="Today's task completion" />
            )}

            {importantItems.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {importantItems.map((item) => {
                  const isTask = item.kind === 'task';
                  const isDone = item.status === 'completed';
                  const isOverdue = Boolean(item.overdue);
                  return (
                    <ListRow
                      key={item.key}
                      as="li"
                      compact
                      done={isDone}
                      control={
                        isTask ? (
                          <button
                            type="button"
                            className={`hv-habit-dot-btn ${isDone ? 'is-done' : ''}`}
                            disabled={busyId === item.id}
                            onClick={() => toggleTask(item)}
                            aria-pressed={isDone}
                            aria-label={`${isDone ? 'Reopen' : 'Complete'} ${item.title}`}
                          >
                            {isDone && <Check size={13} aria-hidden />}
                          </button>
                        ) : undefined
                      }
                      title={
                        isTask ? (
                          item.title
                        ) : (
                          <Link to={item.link} className="hv-w-row-link">
                            {item.title}
                          </Link>
                        )
                      }
                      meta={
                        <Badge
                          tone={
                            isDone
                              ? 'success'
                              : isOverdue || item.priority === 'urgent'
                                ? 'warning'
                                : item.status === 'in_progress' || item.kind === 'exam'
                                  ? 'primary'
                                  : undefined
                          }
                        >
                          {isDone
                            ? 'Completed'
                            : isOverdue
                              ? 'Overdue'
                              : item.kind === 'exam'
                                ? (item.days_remaining === 0 ? 'Exam today' : 'Exam tomorrow')
                                : item.priority === 'urgent'
                                  ? 'Urgent'
                                  : statusLabel(item.status)}
                        </Badge>
                      }
                    />
                  );
                })}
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

            {attentionItems.length > 0 && (
              <>
                <div className="hv-w-subhead hv-w-overdue">
                  <AlertTriangle size={13} aria-hidden /> Needs attention
                </div>
                <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {attentionItems.map((item) => (
                    <ListRow
                      key={item.key}
                      as="li"
                      compact
                      title={
                        <Link to={item.link} className="hv-w-row-link">
                          {item.title}
                        </Link>
                      }
                      meta={<span className="hv-w-overdue hv-w-meta">{item.reason}</span>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            {upcomingItems.length > 0 && (
              <>
                <div className="hv-w-subhead">Upcoming deadlines</div>
                <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {upcomingItems.map((item) => (
                    <ListRow
                      key={item.key}
                      as="li"
                      compact
                      title={
                        <Link to={item.link} className="hv-w-row-link">
                          {item.title}
                        </Link>
                      }
                      meta={<time dateTime={item.date}>{formatTaskDate(item.date)}</time>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            {recentActivity.length > 0 && (
              <>
                <div className="hv-w-subhead">Recent activity</div>
                <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {recentActivity.map((entry) => (
                    <ListRow
                      key={`recent-${entry.key}`}
                      as="li"
                      compact
                      done={entry.done}
                      title={
                        <Link to={entry.link} className="hv-w-row-link">
                          {entry.title}
                        </Link>
                      }
                      meta={<span className="hv-w-meta">{activityLabel(entry)}</span>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            <div className="hv-w-footer">
              <span className={overdueCount > 0 ? 'hv-w-overdue hv-w-meta' : 'hv-w-meta'}>
                {overdueCount} overdue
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
