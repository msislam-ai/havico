import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, CalendarClock, Clock3, Play, Target } from 'lucide-react';
import { api } from '../../services/api';
import { formatDate } from '../../utils/dateTime';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';

function durationLabel(seconds) {
  const minutes = Math.floor(Number(seconds || 0) / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours}h ${remainder}m` : `${remainder}m`;
}

function dateLabel(date) {
  return formatDate(date);
}

export default function StudyWidget() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get('/study/widget'));
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const targetSeconds = Number(data?.today.target_min || 0) * 60;
  const progress = targetSeconds ? Math.min(100, Math.round((data.today.actual_seconds / targetSeconds) * 100)) : 0;

  return (
    <Card className="hv-widget hv-study-widget">
      <CardHeader>
        <h3 className="hv-widget__title">Study</h3>
        <Link to="/study" className="hv-study-widget__all">View all <span aria-hidden>→</span></Link>
      </CardHeader>
      <CardBody>
        {error ? (
          <EmptyState icon={AlertTriangle} title="Couldn't load study progress" text={error.message} action={<Button size="sm" onClick={load}>Try again</Button>} />
        ) : !data ? (
          <div aria-busy="true"><Skeleton height={150} /></div>
        ) : (
          <>
            <div className="hv-study-widget__summary">
              <span><strong>{durationLabel(data.today.actual_seconds)}</strong> studied today</span>
              <span><Target size={14} aria-hidden /> {durationLabel(targetSeconds)} daily target</span>
            </div>
            <div className="hv-task-progress" role="progressbar" aria-label="Daily study target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <span style={{ width: `${progress}%` }} />
            </div>

            {data.active && (
              <div className="hv-study-widget__active">
                <Badge tone={data.active.status === 'paused' ? 'warning' : 'success'}>
                  {data.active.status === 'paused' ? 'Paused' : 'In progress'}
                </Badge>
                <span>{data.active.subject_name
                  ? `${data.active.subject_name}${data.active.topic_title ? ` · ${data.active.topic_title}` : ''}`
                  : 'Focus timer already running'}</span>
                <Link to="/focus" aria-label="Open active focus timer">Open timer</Link>
              </div>
            )}

            {data.upcoming.length > 0 && (
              <section className="hv-study-widget__section">
                <strong><CalendarClock size={14} aria-hidden /> Upcoming study</strong>
                {data.upcoming.slice(0, 3).map((plan) => (
                  <Link key={plan.id} to="/study">
                    <span>{plan.topic_title || plan.subject_name}</span>
                    <time>{dateLabel(plan.planned_date)} · {plan.planned_min}m</time>
                  </Link>
                ))}
              </section>
            )}

            {data.recent_subjects.length > 0 && (
              <section className="hv-study-widget__section hv-study-widget__recent">
                <strong><Clock3 size={14} aria-hidden /> Recently studied</strong>
                <div>
                  {data.recent_subjects.map((subject) => (
                    <span key={subject.subject_id}><i style={{ backgroundColor: subject.color || 'var(--primary)' }} />{subject.name}</span>
                  ))}
                </div>
              </section>
            )}

            {data.recent_subjects.length === 0 && data.upcoming.length === 0 && (
              <div className="hv-study-widget__empty">
                <BookOpen size={18} aria-hidden />
                <span>{data.subject_count ? 'Plan a block or start a study session.' : 'Add a subject to start tracking study.'}</span>
              </div>
            )}

            <Link className="hv-study-widget__start" to={data.active ? '/focus' : data.subject_count ? '/study?start=1' : '/study?new=subject'}>
              <Play size={15} aria-hidden /> {data.active ? 'Continue session' : data.subject_count ? 'Start study session' : 'Add a subject'}
            </Link>
          </>
        )}
      </CardBody>
    </Card>
  );
}
