import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Briefcase, Plus } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import { ProgressBar } from '../ui/Progress';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';
import ProjectFormModal from './ProjectFormModal';
import { formatTaskDate } from '../../utils/taskDates';

const STATUS_LABELS = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', archived: 'Archived' };

export default function ProjectsWidget() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/projects/widget');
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
    const stopData = subscribeDataChange(['/tasks', '/projects', '/dashboard', '/users/me'], () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const createProject = async (project) => {
    setSaving(true);
    try {
      await api.post('/projects', project);
      setModalOpen(false);
      toast.success('Project created.');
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
        title="Projects"
        actions={
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setModalOpen(true)}>
            New
          </Button>
        }
      >
        {error ? (
          <EmptyState
            compact
            icon={AlertTriangle}
            title="Couldn't load projects"
            text={error.message}
            action={<Button size="sm" onClick={() => load()}>Try again</Button>}
          />
        ) : !data ? (
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton height={34} />
            <Skeleton height={34} />
          </div>
        ) : (
          <>
            {data.active_projects.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {data.active_projects.slice(0, 4).map((project) => {
                  const percent = Number(project.progress_percent) || 0;
                  return (
                    <ListRow
                      key={project.id}
                      as="li"
                      compact
                      control={
                        <span
                          className="hv-w-dot"
                          style={{ backgroundColor: project.color || 'var(--primary)' }}
                          aria-hidden
                        />
                      }
                      title={
                        <Link to={`/projects/${project.id}`} className="hv-w-row-link">
                          {project.name}
                        </Link>
                      }
                      sub={`${project.task_count} task${project.task_count === 1 ? '' : 's'}`}
                      meta={
                        <div className="hv-w-progress-inline">
                          <ProgressBar value={percent} size="sm" label={`${project.name} progress`} />
                          <span>{percent}%</span>
                        </div>
                      }
                    />
                  );
                })}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={Briefcase}
                title="No active projects"
                text="Group related tasks and milestones into a project."
                action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setModalOpen(true)}>Create project</Button>}
              />
            )}

            {data.overdue_projects?.length > 0 && (
              <>
                <div className="hv-w-subhead hv-w-overdue">
                  <AlertTriangle size={13} aria-hidden /> Overdue projects
                </div>
                <ListRows>
                  {data.overdue_projects.slice(0, 2).map((project) => (
                    <ListRow
                      key={project.id}
                      compact
                      title={
                        <Link to={`/projects/${project.id}`} className="hv-w-row-link">
                          {project.name}
                        </Link>
                      }
                      meta={<time className="hv-w-overdue" dateTime={project.deadline}>{formatTaskDate(project.deadline)}</time>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            {data.upcoming_deadlines.length > 0 && (
              <>
                <div className="hv-w-subhead">Upcoming deadlines</div>
                <ListRows>
                  {data.upcoming_deadlines.slice(0, 2).map((project) => (
                    <ListRow
                      key={project.id}
                      compact
                      title={
                        <Link to={`/projects/${project.id}`} className="hv-w-row-link">
                          {project.name}
                        </Link>
                      }
                      meta={<time dateTime={project.deadline}>{formatTaskDate(project.deadline)}</time>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            {data.recently_updated.length > 0 && data.active_projects.length === 0 && (
              <>
                <div className="hv-w-subhead">Recently updated</div>
                <ListRows>
                  {data.recently_updated.slice(0, 3).map((project) => (
                    <ListRow
                      key={project.id}
                      compact
                      title={
                        <Link to={`/projects/${project.id}`} className="hv-w-row-link">
                          {project.name}
                        </Link>
                      }
                      meta={<Badge>{STATUS_LABELS[project.status] || project.status}</Badge>}
                    />
                  ))}
                </ListRows>
              </>
            )}

            <div className="hv-w-footer">
              <span />
              <Link to="/projects" className="hv-w-link">
                All projects <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </>
        )}
      </Section>
      <ProjectFormModal open={modalOpen} onClose={() => setModalOpen(false)} onSave={createProject} saving={saving} />
    </>
  );
}
