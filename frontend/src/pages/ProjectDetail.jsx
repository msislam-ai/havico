import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Archive, CalendarDays, Check, Circle, Clock3, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { formatTaskDate } from '../utils/taskDates';
import { formatDateTime } from '../utils/dateTime';
import { useAuth } from '../context/AuthContext';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import TaskFormModal from '../components/tasks/TaskFormModal';
import ProjectFormModal from '../components/projects/ProjectFormModal';
import ProjectMilestoneModal from '../components/projects/ProjectMilestoneModal';
import './Projects.css';

const TASK_STATUSES = [
  ['pending', 'Pending'],
  ['in_progress', 'In progress'],
  ['in_review', 'In review'],
  ['completed', 'Completed'],
];
const PRIORITY_TONE = { urgent: 'danger', high: 'primary', low: 'success' };
const ACTIVITY_LABELS = {
  project_created: 'Project created',
  project_updated: 'Project updated',
  project_archived: 'Project archived',
  project_restored: 'Project restored',
  task_created: 'Task added',
  task_updated: 'Task updated',
  task_completed: 'Task completed',
  task_deleted: 'Task deleted',
  task_assigned: 'Task assigned',
  task_unassigned: 'Task unassigned',
  subtask_created: 'Subtask added',
  subtask_updated: 'Subtask updated',
  subtask_deleted: 'Subtask deleted',
  milestone_created: 'Milestone added',
  milestone_updated: 'Milestone updated',
  milestone_completed: 'Milestone completed',
  milestone_deleted: 'Milestone deleted',
};

function formatActivityDate(value, timeZone) {
  return formatDateTime(`${value.replace(' ', 'T')}Z`, { timeZone });
}

function ProjectTask({ task, busy, onEdit, onDelete, onStatusChange, onAddSubtask, onToggleSubtask, onDeleteSubtask }) {
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const completed = task.status === 'completed';
  return (
    <article className={`hv-project-task ${completed ? 'is-completed' : ''}`}>
      <div className="hv-project-task__head">
        <div className="hv-project-task__main">
          {completed ? <Check size={17} aria-hidden /> : <Circle size={17} aria-hidden />}
          <div>
            <h3>{task.title}</h3>
            {task.description && <p>{task.description}</p>}
            <div className="hv-project-task__meta">
              <Badge tone={PRIORITY_TONE[task.priority]}>{task.priority}</Badge>
              {task.due_date && <span><CalendarDays size={13} aria-hidden /> {formatTaskDate(task.due_date)}</span>}
            </div>
          </div>
        </div>
        <div className="hv-project-task__actions">
          <label className="hv-sr-only" htmlFor={`project-task-status-${task.id}`}>Status for {task.title}</label>
          <select
            id={`project-task-status-${task.id}`}
            className="hv-select"
            value={task.status}
            disabled={busy}
            onChange={(event) => onStatusChange(task, event.target.value)}
          >
            {TASK_STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <Button variant="ghost" size="sm" iconOnly onClick={() => onEdit(task)} aria-label={`Edit ${task.title}`} disabled={busy}>
            <Pencil size={15} aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" iconOnly onClick={() => onDelete(task)} aria-label={`Delete ${task.title}`} disabled={busy}>
            <Trash2 size={15} aria-hidden />
          </Button>
        </div>
      </div>
      <div className="hv-project-subtasks">
        {task.subtasks.map((subtask) => (
          <div className={`hv-project-subtask ${subtask.done ? 'is-done' : ''}`} key={subtask.id}>
            <label>
              <input
                type="checkbox"
                checked={subtask.done}
                onChange={() => onToggleSubtask(task, subtask)}
                disabled={busy}
              />
              <span>{subtask.title}</span>
            </label>
            <Button variant="ghost" size="sm" iconOnly aria-label={`Delete subtask ${subtask.title}`} onClick={() => onDeleteSubtask(task, subtask)} disabled={busy}>
              <Trash2 size={13} aria-hidden />
            </Button>
          </div>
        ))}
        <form
          className="hv-project-subtask-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!subtaskTitle.trim()) return;
            if (await onAddSubtask(task, subtaskTitle.trim())) setSubtaskTitle('');
          }}
        >
          <label className="hv-sr-only" htmlFor={`subtask-title-${task.id}`}>New subtask for {task.title}</label>
          <input id={`subtask-title-${task.id}`} className="hv-input" value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)} placeholder="Add a subtask" maxLength={255} />
          <Button type="submit" variant="ghost" size="sm" iconOnly aria-label={`Add subtask to ${task.title}`} disabled={busy || !subtaskTitle.trim()}>
            <Plus size={15} aria-hidden />
          </Button>
        </form>
      </div>
    </article>
  );
}

export default function ProjectDetail() {
  const { profile } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [editingProject, setEditingProject] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [milestoneModalOpen, setMilestoneModalOpen] = useState(false);
  const [editingMilestone, setEditingMilestone] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDetail(await api.get(`/projects/${id}`));
    } catch (loadError) {
      setError(loadError);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const run = async (action, successMessage) => {
    setSaving(true);
    try {
      await action();
      toast.success(successMessage);
      await load();
      return true;
    } catch (actionError) {
      toast.error(actionError.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveProject = async (data) => {
    if (await run(() => api.patch(`/projects/${id}`, data), 'Project updated.')) setEditingProject(false);
  };

  const saveTask = async (data) => {
    const saved = await run(
      () => editingTask ? api.patch(`/tasks/${editingTask.id}`, data) : api.post('/tasks', { ...data, project_id: id }),
      editingTask ? 'Task updated.' : 'Task added to project.'
    );
    if (saved) {
      setTaskModalOpen(false);
      setEditingTask(null);
    }
  };

  const changeTaskStatus = async (task, status) => {
    setBusyTaskId(task.id);
    await run(() => api.patch(`/tasks/${task.id}/status`, { status }), status === 'completed' ? 'Task completed.' : 'Task status updated.');
    setBusyTaskId(null);
  };

  const addSubtask = async (task, title) => {
    setBusyTaskId(task.id);
    try {
      return await run(() => api.post(`/tasks/${task.id}/subtasks`, { title }), 'Subtask added.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const toggleSubtask = async (task, subtask) => {
    setBusyTaskId(task.id);
    await run(() => api.patch(`/tasks/${task.id}/subtasks/${subtask.id}`, { done: !subtask.done }), subtask.done ? 'Subtask reopened.' : 'Subtask completed.');
    setBusyTaskId(null);
  };

  const deleteSubtask = async (task, subtask) => {
    setBusyTaskId(task.id);
    await run(() => api.delete(`/tasks/${task.id}/subtasks/${subtask.id}`), 'Subtask deleted.');
    setBusyTaskId(null);
  };

  const saveMilestone = async (data) => {
    const saved = await run(
      () => editingMilestone
        ? api.patch(`/projects/${id}/milestones/${editingMilestone.id}`, data)
        : api.post(`/projects/${id}/milestones`, data),
      editingMilestone ? 'Milestone updated.' : 'Milestone added.'
    );
    if (saved) {
      setMilestoneModalOpen(false);
      setEditingMilestone(null);
    }
  };

  const toggleMilestone = async (milestone) => {
    await run(
      () => api.patch(`/projects/${id}/milestones/${milestone.id}`, { completed: !milestone.completed }),
      milestone.completed ? 'Milestone reopened.' : 'Milestone completed.'
    );
  };

  const deleteRecord = async () => {
    if (!deleting) return;
    if (deleting.kind === 'project') {
      setSaving(true);
      try {
        await api.delete(`/projects/${id}`);
        toast.success('Project and its tasks were deleted.');
        navigate('/projects', { replace: true });
      } catch (deleteError) {
        toast.error(deleteError.message);
      } finally {
        setSaving(false);
        setDeleting(null);
      }
      return;
    }
    const deleted = await run(
      () => api.delete(`/projects/${id}/milestones/${deleting.record.id}`),
      'Milestone deleted.'
    );
    if (deleted) setDeleting(null);
  };

  const project = detail?.project;
  const progress = Number(project?.progress_percent) || 0;
  const upcomingMilestones = useMemo(
    () => detail?.milestones.filter((milestone) => !milestone.completed) || [],
    [detail]
  );

  return (
    <>
      {error ? (
        <Card><EmptyState icon={AlertTriangle} title="Couldn't load this project" text={error.message} action={<Button onClick={load}>Try again</Button>} /></Card>
      ) : !detail ? (
        <div aria-busy="true"><Skeleton height={360} /></div>
      ) : (
        <>
          <div className="hv-page-head hv-project-detail-head">
            <div>
              <Link to="/projects" className="hv-project-back">← All projects</Link>
              <div className="hv-project-detail-title">
                <span style={{ backgroundColor: project.color || 'var(--primary)' }} aria-hidden />
                <h1>{project.name}</h1>
              </div>
              <div className="hv-project-detail-badges">
                <Badge>{project.status.replace('_', ' ')}</Badge>
                <Badge tone={PRIORITY_TONE[project.priority]}>{project.priority}</Badge>
                {project.category && <Badge>{project.category}</Badge>}
              </div>
            </div>
            <div className="hv-project-detail-actions">
              <Button variant="secondary" icon={Pencil} onClick={() => setEditingProject(true)}>Edit</Button>
              {project.status === 'archived' ? (
                <Button variant="secondary" icon={RotateCcw} loading={saving} onClick={() => run(() => api.post(`/projects/${id}/restore`, {}), 'Project restored.')}>Restore</Button>
              ) : (
                <Button variant="secondary" icon={Archive} loading={saving} onClick={() => run(() => api.post(`/projects/${id}/archive`, {}), 'Project archived.')}>Archive</Button>
              )}
              <Button variant="danger" icon={Trash2} onClick={() => setDeleting({ kind: 'project', record: project })}>Delete</Button>
            </div>
          </div>

          <div className="hv-project-detail-grid">
            <section className="hv-project-detail-main">
              <Card className="hv-project-overview-card">
                <CardHeader><h2>Project overview</h2></CardHeader>
                <CardBody>
                  {project.description ? <p className="hv-project-description">{project.description}</p> : <p className="hv-muted">No project description yet.</p>}
                  <div className="hv-project-overview-meta">
                    <span><strong>Start date</strong>{project.start_date ? formatTaskDate(project.start_date) : 'Not set'}</span>
                    <span><strong>Deadline</strong>{project.deadline ? formatTaskDate(project.deadline) : 'Not set'}</span>
                    <span><strong>Priority</strong>{project.priority}</span>
                    <span><strong>Tasks</strong>{project.completed_tasks} / {project.task_count} complete</span>
                  </div>
                  <div className="hv-project-progress">
                    <div><strong>Overall progress</strong><span>{progress}%</span></div>
                    <div className="hv-task-progress" role="progressbar" aria-label={`${project.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                      <span style={{ width: `${progress}%` }} />
                    </div>
                  </div>
                  {project.deadline && (
                    <div className="hv-project-deadline-info">
                      <CalendarDays size={16} aria-hidden />
                      <span>Deadline: {formatTaskDate(project.deadline)}</span>
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHeader>
                  <div><h2>Project tasks</h2><p className="hv-muted">Tasks use the same Havico task system and can have subtasks.</p></div>
                  {project.status !== 'archived' && <Button variant="primary" size="sm" icon={Plus} onClick={() => { setEditingTask(null); setTaskModalOpen(true); }}>Add task</Button>}
                </CardHeader>
                <CardBody>
                  {detail.tasks.length ? (
                    <div className="hv-project-tasks">
                      {detail.tasks.map((task) => (
                        <ProjectTask
                          key={task.id}
                          task={task}
                          busy={busyTaskId === task.id}
                          onEdit={(item) => { setEditingTask(item); setTaskModalOpen(true); }}
                          onDelete={(item) => setDeleting({ kind: 'task', record: item })}
                          onStatusChange={changeTaskStatus}
                          onAddSubtask={addSubtask}
                          onToggleSubtask={toggleSubtask}
                          onDeleteSubtask={deleteSubtask}
                        />
                      ))}
                    </div>
                  ) : (
                    <EmptyState icon={Circle} title="No project tasks yet" text={project.status === 'archived' ? 'This archived project has no tasks.' : 'Add tasks to track progress and break work into subtasks.'} />
                  )}
                </CardBody>
              </Card>
            </section>

            <aside className="hv-project-detail-side">
              <Card>
                <CardHeader>
                  <div><h2>Milestones</h2><p className="hv-muted">{upcomingMilestones.length} remaining</p></div>
                  {project.status !== 'archived' && <Button variant="ghost" size="sm" icon={Plus} onClick={() => { setEditingMilestone(null); setMilestoneModalOpen(true); }}>Add</Button>}
                </CardHeader>
                <CardBody>
                  {detail.milestones.length ? (
                    <ul className="hv-project-milestones">
                      {detail.milestones.map((milestone) => (
                        <li key={milestone.id} className={milestone.completed ? 'is-completed' : ''}>
                          <button
                            type="button"
                            className="hv-project-milestone__check"
                            onClick={() => toggleMilestone(milestone)}
                            disabled={saving || project.status === 'archived'}
                            aria-label={milestone.completed ? `Reopen ${milestone.title}` : `Complete ${milestone.title}`}
                          >
                            {milestone.completed ? <Check size={15} aria-hidden /> : <Circle size={15} aria-hidden />}
                          </button>
                          <span><strong>{milestone.title}</strong><small>{milestone.due_date ? formatTaskDate(milestone.due_date) : 'No deadline'}</small></span>
                          {project.status !== 'archived' && (
                            <>
                              <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditingMilestone(milestone); setMilestoneModalOpen(true); }} aria-label={`Edit ${milestone.title}`}><Pencil size={14} aria-hidden /></Button>
                              <Button variant="ghost" size="sm" iconOnly onClick={() => setDeleting({ kind: 'milestone', record: milestone })} aria-label={`Delete ${milestone.title}`}><Trash2 size={14} aria-hidden /></Button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="hv-project-empty">Add milestones to make key deadlines visible.</p>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHeader><h2>Activity history</h2></CardHeader>
                <CardBody>
                  {detail.activity.length ? (
                    <ol className="hv-project-activity">
                      {detail.activity.map((activity) => (
                        <li key={activity.id}>
                          <span className="hv-project-activity__icon"><Clock3 size={14} aria-hidden /></span>
                          <div>
                            <strong>{ACTIVITY_LABELS[activity.action] || 'Project activity'}</strong>
                            <p>{activity.summary}</p>
                            <time dateTime={activity.created_at}>{formatActivityDate(activity.created_at, profile.user.timezone)}</time>
                          </div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="hv-project-empty">Project activity will appear here.</p>
                  )}
                </CardBody>
              </Card>
            </aside>
          </div>
        </>
      )}

      <ProjectFormModal open={editingProject} onClose={() => setEditingProject(false)} project={project} onSave={saveProject} saving={saving} />
      <TaskFormModal
        open={taskModalOpen}
        onClose={() => setTaskModalOpen(false)}
        task={editingTask}
        projects={[project].filter(Boolean)}
        projectId={project?.id ? String(project.id) : ''}
        lockProject
        onSave={saveTask}
        saving={saving}
      />
      <ProjectMilestoneModal
        open={milestoneModalOpen}
        onClose={() => setMilestoneModalOpen(false)}
        milestone={editingMilestone}
        onSave={saveMilestone}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title={deleting?.kind === 'project' ? 'Delete project and tasks?' : deleting?.kind === 'task' ? 'Delete task?' : 'Delete milestone?'}
        message={deleting?.kind === 'project'
          ? 'Delete this project and all its tasks, subtasks, milestones, and activity history? This cannot be undone.'
          : deleting?.kind === 'task'
            ? `Delete “${deleting.record.title}” and its subtasks?`
            : deleting?.kind === 'milestone'
              ? `Delete milestone “${deleting.record.title}”?`
              : ''}
        confirmLabel={deleting?.kind === 'project' ? 'Delete project' : deleting?.kind === 'task' ? 'Delete task' : 'Delete milestone'}
        danger
        loading={saving}
        onConfirm={async () => {
          if (deleting?.kind === 'task') {
            if (await run(() => api.delete(`/tasks/${deleting.record.id}`), 'Task deleted.')) setDeleting(null);
          } else {
            await deleteRecord();
          }
        }}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
