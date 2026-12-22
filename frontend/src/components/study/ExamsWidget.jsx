import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpenCheck, CalendarDays, Plus } from 'lucide-react';
import { api } from '../../services/api';
import { formatDate } from '../../utils/dateTime';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import '../../pages/Exams.css';

function dateLabel(date) {
  return formatDate(date);
}

export default function ExamsWidget() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get('/exams/widget'));
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  const next = data?.upcoming[0] || null;

  return (
    <Card className="hv-widget hv-exams-widget">
      <CardHeader>
        <h3 className="hv-widget__title">Upcoming exams</h3>
        <Link to="/exams">View all <span aria-hidden>→</span></Link>
      </CardHeader>
      <CardBody>
        {error ? (
          <EmptyState icon={AlertTriangle} title="Couldn't load exams" text={error.message} action={<Button size="sm" onClick={load}>Try again</Button>} />
        ) : !data ? (
          <div aria-busy="true"><Skeleton height={150} /></div>
        ) : (
          <>
            {next ? (
              <Link className="hv-exams-widget__next" to={`/exams/${next.id}`}>
                <span className="hv-exams-widget__countdown">
                  {next.days_remaining === 0 ? 'Today' : `${next.days_remaining}d`}
                </span>
                <span className="hv-exams-widget__next-main">
                  <strong>{next.title}</strong>
                  <span>{next.subject_name || 'No subject'} · {dateLabel(next.exam_date)}{next.exam_time ? `, ${next.exam_time}` : ''}</span>
                </span>
                <Badge>{next.progress_percent}% ready</Badge>
              </Link>
            ) : (
              <div className="hv-exams-widget__empty">
                <BookOpenCheck size={18} aria-hidden />
                <span>No upcoming exams. Add one when you’re ready.</span>
              </div>
            )}

            {data.upcoming.length > 1 && (
              <section className="hv-exams-widget__list">
                <strong><CalendarDays size={14} aria-hidden /> Next deadlines</strong>
                {data.upcoming.slice(1, 4).map((exam) => (
                  <Link key={exam.id} to={`/exams/${exam.id}`}>
                    <span>{exam.title}</span><time>{dateLabel(exam.exam_date)}</time>
                  </Link>
                ))}
              </section>
            )}

            {data.recently_completed.length > 0 && (
              <section className="hv-exams-widget__list hv-exams-widget__recent">
                <strong>Recently completed</strong>
                {data.recently_completed.slice(0, 2).map((exam) => (
                  <Link key={exam.id} to={`/exams/${exam.id}`}>
                    <span>{exam.title}</span><time>{dateLabel(exam.exam_date)}</time>
                  </Link>
                ))}
              </section>
            )}

            <Link className="hv-exams-widget__add" to="/exams?new=1"><Plus size={15} aria-hidden /> Add exam</Link>
          </>
        )}
      </CardBody>
    </Card>
  );
}
