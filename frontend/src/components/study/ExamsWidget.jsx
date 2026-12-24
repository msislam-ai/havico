import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BookOpenCheck, CalendarDays, Plus } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { formatDate } from '../../utils/dateTime';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';

export default function ExamsWidget() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/exams/widget');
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
      ['/exams', '/study', '/dashboard', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const next = data?.upcoming[0] || null;

  return (
    <Section
      ruled
      title="Upcoming exams"
      actions={
        <Link to="/exams" className="hv-w-link">
          View all <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      {error ? (
        <EmptyState
          compact
          icon={AlertTriangle}
          title="Couldn't load exams"
          text={error.message}
          action={<Button size="sm" onClick={() => load()}>Try again</Button>}
        />
      ) : !data ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={64} />
          <Skeleton height={24} />
        </div>
      ) : (
        <>
          {next ? (
            <Link className="hv-exam-next" to={`/exams/${next.id}`}>
              <span className="hv-exam-next__days">
                {next.days_remaining === 0 ? 'Today' : `${next.days_remaining}d`}
              </span>
              <span className="hv-exam-next__info">
                <strong>{next.title}</strong>
                <span>
                  {next.subject_name || 'No subject'} · {formatDate(next.exam_date)}
                  {next.exam_time ? `, ${next.exam_time}` : ''}
                </span>
              </span>
              <Badge tone="accent">{next.progress_percent}% ready</Badge>
            </Link>
          ) : (
            <EmptyState
              compact
              icon={BookOpenCheck}
              title="No upcoming exams"
              text="Add an exam date to track countdown and readiness."
            />
          )}

          {data.upcoming.length > 1 && (
            <>
              <div className="hv-w-subhead">
                <CalendarDays size={13} aria-hidden /> Next deadlines
              </div>
              <ListRows>
                {data.upcoming.slice(1, 4).map((exam) => (
                  <ListRow
                    key={exam.id}
                    compact
                    title={
                      <Link to={`/exams/${exam.id}`} className="hv-w-row-link">
                        {exam.title}
                      </Link>
                    }
                    meta={<time>{formatDate(exam.exam_date)}</time>}
                  />
                ))}
              </ListRows>
            </>
          )}

          {data.recently_completed.length > 0 && (
            <>
              <div className="hv-w-subhead">Recently completed</div>
              <ListRows>
                {data.recently_completed.slice(0, 2).map((exam) => (
                  <ListRow
                    key={exam.id}
                    compact
                    title={
                      <Link to={`/exams/${exam.id}`} className="hv-w-row-link">
                        {exam.title}
                      </Link>
                    }
                    meta={<time>{formatDate(exam.exam_date)}</time>}
                  />
                ))}
              </ListRows>
            </>
          )}

          <div className="hv-w-footer">
            <span />
            <Link className="hv-w-link" to="/exams?new=1">
              <Plus size={14} aria-hidden /> Add exam
            </Link>
          </div>
        </>
      )}
    </Section>
  );
}
