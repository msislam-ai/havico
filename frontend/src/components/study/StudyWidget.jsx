import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BookOpen, CalendarClock, Clock3, Play } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { formatDate } from '../../utils/dateTime';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import { ProgressBar } from '../ui/Progress';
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

export default function StudyWidget() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/study/widget');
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
    const stopData = subscribeDataChange(
      ['/study', '/focus-sessions', '/focus', '/exams', '/users/me/preferences', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const targetSeconds = Number(data?.today.target_min || 0) * 60;
  const progress = targetSeconds ? Math.min(100, Math.round((data.today.actual_seconds / targetSeconds) * 100)) : 0;

  return (
    <Section
      ruled
      title="Study"
      subtitle={
        data
          ? `${durationLabel(data.today.actual_seconds)} studied today of ${durationLabel(targetSeconds)} target`
          : undefined
      }
      actions={
        <Link to="/study" className="hv-w-link">
          View all <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      {error ? (
        <EmptyState
          compact
          icon={AlertTriangle}
          title="Couldn't load study progress"
          text={error.message}
          action={<Button size="sm" onClick={() => load()}>Try again</Button>}
        />
      ) : !data ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={8} />
          <Skeleton height={30} />
        </div>
      ) : (
        <>
          <ProgressBar value={progress} tone="accent" label="Daily study target progress" />

          {data.active && (
            <div className="hv-study-active">
              <Badge tone={data.active.status === 'paused' ? 'warning' : 'success'}>
                {data.active.status === 'paused' ? 'Paused' : 'In progress'}
              </Badge>
              <span>
                {data.active.subject_name
                  ? `${data.active.subject_name}${data.active.topic_title ? ` · ${data.active.topic_title}` : ''}`
                  : 'Focus timer already running'}
              </span>
              <Link to="/focus" className="hv-w-link">Open</Link>
            </div>
          )}

          {data.upcoming.length > 0 && (
            <>
              <div className="hv-w-subhead">
                <CalendarClock size={13} aria-hidden /> Upcoming study
              </div>
              <ListRows>
                {data.upcoming.slice(0, 3).map((plan) => (
                  <ListRow
                    key={plan.id}
                    compact
                    title={
                      <Link to="/study" className="hv-w-row-link">
                        {plan.topic_title || plan.subject_name}
                      </Link>
                    }
                    meta={<time>{formatDate(plan.planned_date)} · {plan.planned_min}m</time>}
                  />
                ))}
              </ListRows>
            </>
          )}

          {data.recent_subjects.length > 0 && (
            <>
              <div className="hv-w-subhead">
                <Clock3 size={13} aria-hidden /> Recently studied
              </div>
              <div className="hv-study-subjects">
                {data.recent_subjects.map((subject) => (
                  <span key={subject.subject_id} className="hv-study-subject-chip">
                    <span
                      className="hv-w-dot"
                      style={{ backgroundColor: subject.color || 'var(--accent)' }}
                      aria-hidden
                    />
                    {subject.name}
                  </span>
                ))}
              </div>
            </>
          )}

          {data.recent_subjects.length === 0 && data.upcoming.length === 0 && (
            <EmptyState
              compact
              icon={BookOpen}
              title={data.subject_count ? 'No upcoming study blocks' : 'Add your first subject'}
              text={data.subject_count ? 'Plan a block or start a study session.' : 'Add a subject to start tracking study progress.'}
            />
          )}

          <div className="hv-w-footer">
            <span />
            <Link
              className="hv-btn hv-btn--secondary hv-btn--sm"
              to={data.active ? '/focus' : data.subject_count ? '/study?start=1' : '/study?new=subject'}
            >
              <Play size={14} aria-hidden />
              {data.active ? 'Continue session' : data.subject_count ? 'Start session' : 'Add subject'}
            </Link>
          </div>
        </>
      )}
    </Section>
  );
}
