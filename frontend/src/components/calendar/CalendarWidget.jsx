import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Bell, CalendarDays, CalendarPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { formatDate, formatTime } from '../../utils/dateTime';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';

function shortTime(value, timeZone) {
  return formatTime(value, { timeZone });
}

export default function CalendarWidget({ mode = 'today' }) {
  const { profile } = useAuth();
  const [data, setData] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [today, inbox] = await Promise.all([
        api.get('/calendar/today'),
        mode === 'reminders' ? api.get('/notifications?limit=4') : Promise.resolve(null),
      ]);
      setData(today);
      setNotifications(inbox?.notifications || []);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [mode]);

  useEffect(() => {
    load();
  }, [load]);

  const title = mode === 'events' ? 'Upcoming events' : mode === 'reminders' ? 'Important reminders' : "Today's schedule";
  const items = mode === 'events'
    ? data?.upcoming_events || []
    : data?.today_items?.filter((item) => ['event', 'routine'].includes(item.kind)) || [];
  const next = data?.next_event;

  return (
    <Section
      ruled
      title={title}
      actions={
        mode !== 'reminders' ? (
          <Link to="/calendar?new=event" className="hv-w-link" aria-label="Create event">
            <CalendarPlus size={15} aria-hidden /> New
          </Link>
        ) : data?.completed_activities?.length > 0 ? (
          <Badge tone="success">{data.completed_activities.length} done</Badge>
        ) : null
      }
    >
      {error ? (
        <div className="hv-alert hv-w-error" role="status">
          <span>{error}</span>
          <Button size="sm" onClick={load}>Try again</Button>
        </div>
      ) : !data ? (
        <div className="hv-w-skeleton" aria-busy="true">
          <Skeleton height={44} />
          <Skeleton height={24} />
          <Skeleton height={24} />
        </div>
      ) : (
        <>
          {mode === 'reminders' && (
            notifications.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {notifications.map((item) => (
                  <ListRow
                    key={item.id}
                    as="li"
                    compact
                    title={item.title}
                    sub={item.body}
                  />
                ))}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={Bell}
                title="No reminders yet"
                text="Add a reminder to any event or routine."
              />
            )
          )}

          {mode === 'today' && next && (
            <div className="hv-schedule-next">
              <div className="hv-schedule-next__info">
                <span>Next up</span>
                <strong>{next.title}</strong>
              </div>
              <time dateTime={next.starts_at}>{shortTime(next.starts_at, profile.user.timezone)}</time>
            </div>
          )}

          {mode !== 'reminders' && (
            items.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {items.slice(0, 4).map((item) => (
                  <ListRow
                    key={item.id}
                    as="li"
                    compact
                    control={<span className="hv-w-dot" style={{ backgroundColor: item.color || undefined }} aria-hidden />}
                    title={item.title}
                    meta={
                      <time dateTime={item.starts_at}>
                        {item.all_day
                          ? 'All day'
                          : `${mode === 'events' ? `${formatDate(item.starts_at, { timeZone: profile.user.timezone })} · ` : ''}${shortTime(item.starts_at, profile.user.timezone)}`}
                      </time>
                    }
                  />
                ))}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={CalendarDays}
                title={mode === 'events' ? 'No upcoming events' : 'Open day ahead'}
                text={mode === 'events' ? 'No upcoming events or routines.' : 'No events or routines scheduled today.'}
              />
            )
          )}

          {mode === 'today' && data.completed_activities.length > 0 && (
            <div className="hv-w-meta">
              {data.completed_activities.length} completed today
            </div>
          )}

          {mode !== 'reminders' && data.upcoming_deadlines.length > 0 && (
            <>
              <div className="hv-w-subhead">Upcoming deadlines</div>
              <ListRows>
                {data.upcoming_deadlines.slice(0, 3).map((item) => (
                  <ListRow
                    key={item.id}
                    compact
                    title={item.title}
                    meta={<time>{formatDate(item.occurrence_date, { timeZone: profile.user.timezone })}</time>}
                  />
                ))}
              </ListRows>
            </>
          )}

          <div className="hv-w-footer">
            <span />
            <Link to="/calendar" className="hv-w-link">
              View calendar <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </>
      )}
    </Section>
  );
}
