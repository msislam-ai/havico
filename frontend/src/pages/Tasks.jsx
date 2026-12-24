import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarDays, Check, Circle, ListChecks, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localDateString, formatTaskDate } from '../utils/taskDates';
import { notifyRewards } from '../utils/rewardToast';
import { Metric, MetricStrip } from '../components/ui/MetricStrip';
import { ProgressBar } from '../components/ui/Progress';
import Section from '../components/ui/Section';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import TaskFormModal from '../components/tasks/TaskFormModal';
import SubtaskManager from '../components/tasks/SubtaskManager';
import HintBanner from '../components/ui/HintBanner';
import './Tasks.css';

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 };
const PRIORITY_TONE = { urgent: 'danger', high: 'warning', medium: 'primary', low: 'success' };
const STATUSES = [
  ['pending', 'Pending'],
  ['in_progress', 'In Progress'],
  ['in_review', 'In Review'],
  ['completed', 'Completed'],
];

function TaskItem({ task, today, onEdit, onDelete, onStatusChange, onSubtasksChanged, busy }) {
  const [subtasksOpen, setSubtasksOpen] = useState(false);
  const done = task.status === 'completed';

  return (
    <article className={`hv-task-item ${done ? 'is-completed' : ''}`}>
      <div className="hv-task-item__main">
        <div className="hv-task-item__title">
          <button
            type="button"
            className={`hv-task-item__check ${done ? 'is-done' : ''}`}
            disabled={busy}
            aria-pressed={done}
            aria-label={done ? `Mark "${task.title}" as pending` : `Mark "${task.title}" as completed`}
            onClick={() => onStatusChange(task, done ? 'pending' : 'completed')}
          >
            {done && <Check size={13} aria-hidden />}
          </button>
          <h3>{task.title}</h3>
          <Badge tone={PRIORITY_TONE[task.priority]}>{task.priority}</Badge>
        </div>
        {task.description && <p className="hv-task-item__description">{task.description}</p>}
        <div className="hv-task-item__meta">
          {task.due_date && (
            <span className={!done && task.due_date < today ? 'hv-task-item__overdue' : ''}>
              <CalendarDays size={13} aria-hidden /> {formatTaskDate(task.due_date)}
            </span>
          )}
          {task.category && <Badge>{task.category}</Badge>}
          {task.estimated_min && <span>{task.estimated_min} min</span>}
          {task.project_id && (
            <Link to={`/projects/${task.project_id}`} className="hv-task-project-link">
              {task.project_name || 'Project'}
            </Link>
          )}
        </div>
        {Number(task.subtask_total) > 0 && (
          <span className="hv-task-item__subtasks-summary">
            {task.subtask_done || 0}/{task.subtask_total} subtasks complete
          </span>
        )}
        {subtasksOpen && <SubtaskManager task={task} onChanged={onSubtasksChanged} />}
      </div>
      <div className="hv-task-item__actions">
        <label className="hv-sr-only" htmlFor={`task-status-${task.id}`}>Status for {task.title}</label>
        <select
          id={`task-status-${task.id}`}
          className="hv-select hv-task-item__status"
          value={task.status}
          disabled={busy}
          onChange={(event) => onStatusChange(task, event.target.value)}
        >
          {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <Button
          variant="ghost"
          size="sm"
          icon={ListChecks}
          aria-expanded={subtasksOpen}
          aria-label={`${subtasksOpen ? 'Hide' : 'Manage'} subtasks for ${task.title}`}
          onClick={() => setSubtasksOpen((open) => !open)}
        >
          {Number(task.subtask_total) > 0 ? `${task.subtask_done || 0}/${task.subtask_total}` : 'Subtasks'}
        </Button>
        <Button variant="ghost" size="sm" iconOnly disabled={busy} onClick={() => onEdit(task)} aria-label={`Edit ${task.title}`}>
          <Pencil size={15} aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" iconOnly disabled={busy} onClick={() => onDelete(task)} aria-label={`Delete ${task.title}`}>
          <Trash2 size={15} aria-hidden />
        </Button>
      </div>
    </article>
  );
}

function TaskSection({ title, tasks, today, emptyText, onEdit, onDelete, onStatusChange, onSubtasksChanged, busyTaskId }) {
  return (
    <Section ruled title={title} subtitle={`${tasks.length} task${tasks.length === 1 ? '' : 's'}`}>
      {tasks.length ? (
        <div className="hv-task-list">
          {tasks.map((task) => (
            <TaskItem
              key={task.id}
              task={task}
              today={today}
              onEdit={onEdit}
              onDelete={onDelete}
              onStatusChange={onStatusChange}
              onSubtasksChanged={onSubtasksChanged}
              busy={busyTaskId === task.id}
            />
          ))}
        </div>
      ) : (
        <p className="hv-muted hv-task-section__empty">{emptyText}</p>
      )}
    </Section>
  );
}

export default function Tasks() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile } = useAuth();
  const toast = useToast();
  const { user } = profile;
  const today = localDateString(user.timezone);

  const [tasks, setTasks] = useState(null);
  const [projects, setProjects] = useState([]);
  const [projectError, setProjectError] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState(() => searchParams.get('q') || '');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sort, setSort] = useState('due_asc');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [taskData, statsData] = await Promise.all([api.get('/tasks'), api.get('/tasks/stats')]);
      setTasks(taskData.tasks);
      setStats(statsData);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setSearch(searchParams.get('q') || '');
    const requestedId = searchParams.get('task');
    if (!tasks || !requestedId) return;
    const task = tasks.find((item) => String(item.id) === requestedId);
    if (!task) return;
    setEditing(task);
    setFormOpen(true);
    setSearchParams((current) => {
      current.delete('task');
      return current;
    }, { replace: true });
  }, [tasks, searchParams, setSearchParams]);

  useEffect(() => {
    api.get('/projects?include_archived=true')
      .then((result) => setProjects(result.projects))
      .catch((err) => setProjectError(err));
  }, []);

  const filteredTasks = useMemo(() => {
    if (!tasks) return [];
    const term = search.trim().toLocaleLowerCase();
    const result = tasks.filter((task) => {
      const matchesText =
        !term ||
        [task.title, task.description, task.category].some((value) => value?.toLocaleLowerCase().includes(term));
      return (
        matchesText &&
        (!statusFilter || task.status === statusFilter) &&
        (!priorityFilter || task.priority === priorityFilter)
      );
    });
    return result.sort((a, b) => {
      if (sort === 'priority') {
        return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || (a.due_date || '9999').localeCompare(b.due_date || '9999');
      }
      if (sort === 'due_desc') {
        if (!a.due_date) return b.due_date ? 1 : 0;
        if (!b.due_date) return -1;
        return b.due_date.localeCompare(a.due_date);
      }
      if (sort === 'created_desc') return b.created_at.localeCompare(a.created_at);
      return (a.due_date || '9999').localeCompare(b.due_date || '9999');
    });
  }, [tasks, search, statusFilter, priorityFilter, sort]);

  const todayTasks = filteredTasks.filter((task) => task.due_date === today);
  const overdueTasks = filteredTasks.filter((task) => task.due_date && task.due_date < today && task.status !== 'completed');
  const groupedIds = new Set([...todayTasks, ...overdueTasks].map((task) => String(task.id)));
  const otherTasks = filteredTasks.filter((task) => !groupedIds.has(String(task.id)));

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (task) => {
    setEditing(task);
    setFormOpen(true);
  };

  const saveTask = async (data) => {
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/tasks/${editing.id}`, data);
        toast.success('Task updated.');
      } else {
        await api.post('/tasks', data);
        toast.success('Task created.');
      }
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (task, status) => {
    setBusyTaskId(task.id);
    try {
      const res = await api.patch(`/tasks/${task.id}/status`, { status });
      if (status === 'completed') notifyRewards(toast, res?.rewards, 'Task completed.');
      else toast.success('Task status updated.');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyTaskId(null);
    }
  };

  const deleteTask = async () => {
    if (!deleting) return;
    setBusyTaskId(deleting.id);
    try {
      await api.delete(`/tasks/${deleting.id}`);
      toast.success('Task deleted.');
      setDeleting(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyTaskId(null);
    }
  };

  const updateSubtaskProgress = useCallback((taskId, subtasks) => {
    setTasks((current) => current?.map((task) => String(task.id) === String(taskId)
      ? {
          ...task,
          subtask_total: subtasks.length,
          subtask_done: subtasks.filter((subtask) => subtask.done).length,
        }
      : task));
  }, []);

  const overallPct = stats?.total ? Math.round((stats.completed / stats.total) * 100) : 0;

  const itemProps = {
    onEdit: openEdit,
    onDelete: setDeleting,
    onStatusChange: changeStatus,
    onSubtasksChanged: updateSubtaskProgress,
    busyTaskId,
  };

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Tasks</h1>
          <p>Plan your day and keep every priority moving.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={openCreate}>Add task</Button>
      </div>

      <HintBanner
        id="tasks-intro"
        title="Connect tasks to your bigger plans"
        text="Expand any task to break it into subtasks, or link it to a project or goal so progress stays aligned automatically."
      />

      {error ? (
        <EmptyState icon={AlertTriangle} title="Couldn't load tasks" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
      ) : !tasks || !stats ? (
        <div className="hv-task-page" aria-busy="true">
          <Skeleton height={84} />
          <Skeleton height={64} />
          <Skeleton height={240} />
        </div>
      ) : (
        <div className="hv-task-page">
          <MetricStrip
            label="Task completion summary"
            items={[
              { label: 'Total tasks', value: stats.total },
              { label: 'Completed', value: stats.completed, tone: 'success' },
              { label: 'Remaining', value: stats.remaining },
              { label: 'Overdue', value: stats.overdue, tone: stats.overdue > 0 ? 'danger' : undefined },
            ]}
          />

          <div className="hv-task-progress-wrap">
            <div>
              <span>Overall completion</span>
              <strong>{overallPct}%</strong>
            </div>
            <ProgressBar value={overallPct} label="Overall task completion" />
          </div>

          <div className="hv-task-filters">
            <Field label="Search tasks" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, description or category" />
            <Field label="Status" as="select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Field>
            <Field label="Priority" as="select" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
              <option value="">All priorities</option>
              {['urgent', 'high', 'medium', 'low'].map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </Field>
            <Field label="Sort by" as="select" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="due_asc">Due date (earliest)</option>
              <option value="due_desc">Due date (latest)</option>
              <option value="priority">Priority</option>
              <option value="created_desc">Recently created</option>
            </Field>
          </div>

          {projectError && <p className="hv-alert">Project selection is unavailable: {projectError.message}</p>}

          {filteredTasks.length === 0 ? (
            <EmptyState
              icon={search || statusFilter || priorityFilter ? Search : Circle}
              title={search || statusFilter || priorityFilter ? 'No matching tasks' : 'No tasks yet'}
              text={search || statusFilter || priorityFilter ? 'Try changing your search or filters.' : 'Add your first task to get organized.'}
              action={!search && !statusFilter && !priorityFilter ? <Button variant="primary" icon={Plus} onClick={openCreate}>Add task</Button> : undefined}
            />
          ) : (
            <div className="hv-task-sections">
              <TaskSection title="Today's tasks" tasks={todayTasks} today={today} emptyText="Nothing is due today." {...itemProps} />
              <TaskSection title="Overdue tasks" tasks={overdueTasks} today={today} emptyText="You're all caught up." {...itemProps} />
              {otherTasks.length > 0 && <TaskSection title="Other tasks" tasks={otherTasks} today={today} emptyText="" {...itemProps} />}
            </div>
          )}
        </div>
      )}

      <TaskFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        task={editing}
        projects={projects}
        onSave={saveTask}
        saving={saving}
        timeZone={user.timezone}
      />
      <ConfirmDialog
        open={!!deleting}
        title="Delete task?"
        message={deleting ? `“${deleting.title}” will be permanently deleted.` : ''}
        confirmLabel="Delete task"
        danger
        loading={busyTaskId === deleting?.id}
        onConfirm={deleteTask}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
