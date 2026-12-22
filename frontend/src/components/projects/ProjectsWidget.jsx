import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Briefcase, Plus } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';
import ProjectFormModal from './ProjectFormModal';
import { formatTaskDate } from '../../utils/taskDates';

const STATUS_LABELS = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', archived: 'Archived' };

function Progress({ project }) {
  const percent = Number(project.progress_percent) || 0;
  return (
    <div className="hv-project-widget__progress">
      <div><span>{project.task_count} tasks</span><strong>{percent}%</strong></div>
      <div className="hv-task-progress" role="progressbar" aria-label={`${project.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export default function ProjectsWidget() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get('/projects/widget'));
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const createProject = async (project) => {
    setSaving(true);
    try {
      await api.post('/projects', project);
      setModalOpen(false);
      toast.success('Project created.');
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card className="hv-widget hv-project-widget">
        <CardHeader>
          <h3 className="hv-widget__title">Projects</h3>
          <Button size="sm" icon={Plus} onClick={() => setModalOpen(true)}>Quick create</Button>
        </CardHeader>
        <CardBody>
          {error ? (
            <EmptyState icon={AlertTriangle} title="Couldn't load projects" text={error.message} action={<Button size="sm" onClick={load}>Try again</Button>} />
          ) : !data ? (
            <div aria-busy="true"><Skeleton height={116} /></div>
          ) : (
            <>
              {data.active_projects.length ? (
                <ul className="hv-project-widget__list">
                  {data.active_projects.slice(0, 3).map((project) => (
                    <li key={project.id}>
                      <Link to={`/projects/${project.id}`} className="hv-project-widget__name">
                        <span className="hv-project-widget__dot" style={{ backgroundColor: project.color || 'var(--primary)' }} />
                        <span>{project.name}</span>
                      </Link>
                      <Progress project={project} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-project-widget__empty">No active projects yet.</p>
              )}
              {data.upcoming_deadlines.length > 0 && (
                <div className="hv-project-widget__deadlines">
                  <strong>Upcoming deadlines</strong>
                  {data.upcoming_deadlines.slice(0, 2).map((project) => (
                    <Link key={project.id} to={`/projects/${project.id}`}>
                      <span>{project.name}</span><time dateTime={project.deadline}>{formatTaskDate(project.deadline)}</time>
                    </Link>
                  ))}
                </div>
              )}
              {data.recently_updated.length > 0 && (
                <div className="hv-project-widget__recent">
                  <span>Recently updated</span>
                  <div>
                    {data.recently_updated.slice(0, 3).map((project) => (
                      <Link key={project.id} to={`/projects/${project.id}`}>
                        <span>{project.name}</span><Badge>{STATUS_LABELS[project.status] || project.status}</Badge>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              <div className="hv-project-widget__footer">
                <Link to="/projects">All projects <ArrowRight size={14} aria-hidden /></Link>
              </div>
            </>
          )}
        </CardBody>
      </Card>
      <ProjectFormModal open={modalOpen} onClose={() => setModalOpen(false)} onSave={createProject} saving={saving} />
    </>
  );
}
