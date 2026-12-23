import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Archive, Briefcase, CalendarDays, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { formatTaskDate } from '../utils/taskDates';
import { Card } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { MetricStrip, Metric } from '../components/ui/MetricStrip';
import { ProgressBar } from '../components/ui/Progress';
import { ConfirmDialog } from '../components/ui/Modal';
import ProjectFormModal from '../components/projects/ProjectFormModal';
import './Projects.css';

const STATUSES = [
  ['', 'All projects'],
  ['planning', 'Planning'],
  ['active', 'Active'],
  ['on_hold', 'On hold'],
  ['completed', 'Completed'],
  ['archived', 'Archived'],
];
const STATUS_LABELS = Object.fromEntries(STATUSES.filter(([value]) => value).map(([value, label]) => [value, label]));
const PRIORITY_TONE = { urgent: 'danger', high: 'primary', low: 'success' };

function ProjectCard({ project, onEdit, onArchive, onDelete, busy }) {
  const progress = Number(project.progress_percent) || 0;
  return (
    <article className="hv-project-card" style={{ '--project-color': project.color || 'var(--primary)' }}>
      <div className="hv-project-card__header">
        <div className="hv-project-card__identity">
          <span className="hv-project-card__color" aria-hidden />
          <div>
            <Link to={`/projects/${project.id}`} className="hv-project-card__title">{project.name}</Link>
            <div className="hv-project-card__badges">
              <Badge>{STATUS_LABELS[project.status] || project.status}</Badge>
              <Badge tone={PRIORITY_TONE[project.priority]}>{project.priority}</Badge>
              {project.category && <Badge>{project.category}</Badge>}
            </div>
          </div>
        </div>
        <div className="hv-project-card__actions">
          <Button variant="ghost" size="sm" iconOnly onClick={() => onEdit(project)} aria-label={`Edit ${project.name}`} disabled={busy}>
            <Pencil size={15} aria-hidden />
          </Button>
          {project.status === 'archived' ? (
            <Button variant="ghost" size="sm" iconOnly onClick={() => onArchive(project)} aria-label={`Restore ${project.name}`} disabled={busy}>
              <RotateCcw size={15} aria-hidden />
            </Button>
          ) : (
            <Button variant="ghost" size="sm" iconOnly onClick={() => onArchive(project)} aria-label={`Archive ${project.name}`} disabled={busy}>
              <Archive size={15} aria-hidden />
            </Button>
          )}
          <Button variant="ghost" size="sm" iconOnly onClick={() => onDelete(project)} aria-label={`Delete ${project.name}`} disabled={busy}>
            <Trash2 size={15} aria-hidden />
          </Button>
        </div>
      </div>
      {project.description && <p className="hv-project-card__description">{project.description}</p>}
      <div className="hv-project-card__dates">
        {project.start_date && <span>Started {formatTaskDate(project.start_date)}</span>}
        {project.deadline && <span><CalendarDays size={13} aria-hidden /> Due {formatTaskDate(project.deadline)}</span>}
      </div>
      <div className="hv-project-card__progress">
        <div><span>{project.completed_tasks} of {project.task_count} tasks complete</span><strong>{progress}%</strong></div>
        <ProgressBar
          value={progress}
          max={100}
          size="sm"
          tone={project.status === 'completed' ? 'success' : undefined}
          label={`${project.name} progress`}
        />
      </div>
      <Link className="hv-project-card__open" to={`/projects/${project.id}`}>Open project workspace <span aria-hidden>→</span></Link>
    </article>
  );
}

export default function Projects() {
  const toast = useToast();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setProjects((await api.get('/projects?include_archived=true')).projects);
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveProject = async (data) => {
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/projects/${editing.id}`, data);
        toast.success('Project updated.');
      } else {
        await api.post('/projects', data);
        toast.success('Project created.');
      }
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (project) => {
    setBusyProjectId(project.id);
    try {
      if (project.status === 'archived') {
        await api.post(`/projects/${project.id}/restore`, {});
        toast.success('Project restored.');
      } else {
        await api.post(`/projects/${project.id}/archive`, {});
        toast.success('Project archived.');
      }
      await load();
    } catch (actionError) {
      toast.error(actionError.message);
    } finally {
      setBusyProjectId(null);
    }
  };

  const deleteProject = async () => {
    if (!deleting) return;
    setBusyProjectId(deleting.id);
    try {
      await api.delete(`/projects/${deleting.id}`);
      toast.success('Project and its tasks were deleted.');
      setDeleting(null);
      await load();
    } catch (deleteError) {
      toast.error(deleteError.message);
    } finally {
      setBusyProjectId(null);
    }
  };

  const filteredProjects = useMemo(() => {
    if (!projects) return [];
    const term = search.trim().toLocaleLowerCase();
    return projects.filter((project) => (
      (!status || project.status === status) &&
      (!term || [project.name, project.description, project.category].some((value) => value?.toLocaleLowerCase().includes(term)))
    ));
  }, [projects, status, search]);

  const activeCount = projects?.filter((project) => ['planning', 'active', 'on_hold'].includes(project.status)).length || 0;
  const completedCount = projects?.filter((project) => project.status === 'completed').length || 0;
  const archivedCount = projects?.filter((project) => project.status === 'archived').length || 0;

  return (
    <div className="hv-project-page">
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Projects</h1>
          <p>Bring your tasks, milestones, and deadlines together in one workspace.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>New project</Button>
      </div>

      {projects && (
        <MetricStrip label="Project overview">
          <Metric label="Active projects" value={activeCount} tone="primary" />
          <Metric label="Completed" value={completedCount} tone={completedCount > 0 ? 'success' : undefined} />
          <Metric label="Archived" value={archivedCount} />
        </MetricStrip>
      )}

      <div className="hv-project-filters">
        <Field label="Search projects" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Title, description or category" />
        <Field label="Status" as="select" value={status} onChange={(event) => setStatus(event.target.value)}>
          {STATUSES.map(([value, label]) => <option key={value || 'all'} value={value}>{label}</option>)}
        </Field>
      </div>

      {error ? (
        <Card><EmptyState icon={AlertTriangle} title="Couldn't load projects" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} /></Card>
      ) : !projects ? (
        <div className="hv-project-grid" aria-busy="true">{[0, 1, 2].map((item) => <Skeleton key={item} height={190} />)}</div>
      ) : filteredProjects.length ? (
        <div className="hv-project-grid">
          {filteredProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              busy={busyProjectId === project.id}
              onEdit={(item) => { setEditing(item); setFormOpen(true); }}
              onArchive={toggleArchive}
              onDelete={setDeleting}
            />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={search || status ? Search : Briefcase}
            title={search || status ? 'No matching projects' : 'No projects yet'}
            text={search || status ? 'Try another search or status filter.' : 'Create a project to organize its tasks, milestones, and deadlines.'}
            action={!search && !status ? <Button variant="primary" onClick={() => { setEditing(null); setFormOpen(true); }}>Create your first project</Button> : undefined}
          />
        </Card>
      )}

      <ProjectFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        project={editing}
        onSave={saveProject}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title="Delete project and tasks?"
        message={deleting ? `Delete “${deleting.name}” and its associated tasks and subtasks? This cannot be undone. Project milestones and activity history will also be removed.` : ''}
        confirmLabel="Delete project"
        danger
        loading={busyProjectId === deleting?.id}
        onConfirm={deleteProject}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
