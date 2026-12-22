import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Bell, CalendarPlus, CalendarClock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { formatDate, formatTime } from '../../utils/dateTime';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';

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
    <Card className="hv-widget hv-calendar-widget">
      <CardHeader>
        <h3 className="hv-widget__title">{mode === 'reminders' ? <Bell size={17} aria-hidden /> : <CalendarClock size={17} aria-hidden />} {title}</h3>
        {data?.completed_activities?.length > 0 && <span className="hv-calendar-widget__complete">{data.completed_activities.length} complete</span>}
      </CardHeader>
      <CardBody>
        {error ? (
          <div className="hv-alert" role="status">{error}</div>
        ) : !data ? (
          <div className="hv-calendar-widget__loading" aria-busy="true">Loading schedule…</div>
        ) : (
          <>
            {mode === 'reminders' ? (
              notifications.length ? (
                <ul className="hv-calendar-widget__reminders">
                  {notifications.map((item) => (
                    <li key={item.id}>
                      <strong>{item.title}</strong>
                      <span>{item.body}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-calendar-widget__empty">No reminders yet. Add one to an event or routine.</p>
              )
            ) : null}
            {mode === 'today' && data.completed_activities.length > 0 && (
              <div className="hv-calendar-widget__completed">
                <strong>Completed today</strong>
                {data.completed_activities.slice(0, 3).map((item) => <span key={item.id}>{item.title}</span>)}
              </div>
            )}
            {mode === 'today' && next && (
              <div className="hv-calendar-widget__next">
                <span>Next up</span>
                <strong>{next.title}</strong>
                <time dateTime={next.starts_at}>{shortTime(next.starts_at, profile.user.timezone)}</time>
              </div>
            )}
            {mode !== 'reminders' && items.length ? (
              <ul className="hv-calendar-widget__list">
                {items.slice(0, 4).map((item) => (
                  <li key={item.id}>
                    <span className="hv-calendar-widget__dot" style={{ backgroundColor: item.color || undefined }} aria-hidden />
                    <span className="hv-calendar-widget__item-title">{item.title}</span>
                    <time dateTime={item.starts_at}>
                      {item.all_day
                        ? 'All day'
                        : `${mode === 'events' ? `${formatDate(item.starts_at, { timeZone: profile.user.timezone })} · ` : ''}${shortTime(item.starts_at, profile.user.timezone)}`}
                    </time>
                  </li>
                ))}
              </ul>
            ) : mode !== 'reminders' ? (
              <p className="hv-calendar-widget__empty">{mode === 'events' ? 'No upcoming events or routines.' : 'No events or routines scheduled today.'}</p>
            ) : null}
            {mode !== 'reminders' && data.upcoming_deadlines.length > 0 && (
              <div className="hv-calendar-widget__deadlines">
                <strong>Upcoming deadlines</strong>
                {data.upcoming_deadlines.slice(0, 3).map((item) => (
                  <span key={item.id}>
                    {item.title}<time>{formatDate(item.occurrence_date, { timeZone: profile.user.timezone })}</time>
                  </span>
                ))}
              </div>
            )}
            <div className="hv-calendar-widget__actions">
              <Link to="/calendar"><ArrowRight size={14} aria-hidden /> View calendar</Link>
              {mode !== 'reminders' && <Link to="/calendar?new=event" aria-label="Create event"><CalendarPlus size={16} aria-hidden /></Link>}
            </div>
          </>
        )}
        {error && <Button size="sm" onClick={load}>Try again</Button>}
      </CardBody>
    </Card>
  );
}
