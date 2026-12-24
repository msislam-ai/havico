import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, CalendarDays, CalendarPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { formatDate, formatTime } from '../../utils/dateTime';
import { useToast } from '../../context/ToastContext';
import { localToday } from '../../utils/calendar';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import EventFormModal, { initialEventValues } from './EventFormModal';

function shortTime(value, timeZone) {
  return formatTime(value, { timeZone });
}

export default function CalendarWidget({ mode = 'today' }) {
  const { profile } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [error, setError] = useState('');
  const [eventOpen, setEventOpen] = useState(false);
  const [eventInitial, setEventInitial] = useState(null);
  const [eventConflicts, setEventConflicts] = useState([]);
  const [savingEvent, setSavingEvent] = useState(false);
  const requestIdRef = useRef(0);

  const openNewEvent = () => {
    setEventConflicts([]);
    setEventInitial(initialEventValues(localToday(profile.user.timezone)));
    setEventOpen(true);
  };

  const saveEvent = async (payload) => {
    setSavingEvent(true);
    try {
      await api.post('/events', payload);
      setEventOpen(false);
      setEventConflicts([]);
      toast.success('Event created.');
    } catch (err) {
      if (err.code === 'CONFLICT' && err.conflicts?.length) {
        setEventConflicts(err.conflicts);
      } else {
        toast.error(err.message);
      }
    } finally {
      setSavingEvent(false);
    }
  };

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    try {
      const [today, inbox] = await Promise.all([
        api.get('/calendar/today'),
        mode === 'reminders' ? api.get('/notifications?limit=4') : Promise.resolve(null),
      ]);
      if (requestId !== requestIdRef.current) return;
      setData(today);
      setNotifications(inbox?.notifications || []);
      setError('');
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err.message);
    }
  }, [mode]);

  useEffect(() => {
    load();
    const prefixes = mode === 'reminders'
      ? ['/notifications', '/events', '/schedules', '/tasks', '/dashboard', '/users/me']
      : ['/events', '/schedules', '/tasks', '/exams', '/dashboard', '/users/me'];
    const stopData = subscribeDataChange(prefixes, () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [mode, load]);

  const title = mode === 'events' ? 'Upcoming events' : mode === 'reminders' ? 'Important reminders' : "Today's schedule";
  const items = mode === 'events'
    ? (data?.upcoming_events || []).filter((item) => item.status !== 'cancelled' && item.status !== 'completed')
    : (data?.today_items || []).filter((item) => ['event', 'routine'].includes(item.kind) && item.status !== 'cancelled');
  const next = data?.next_event;

  return (
    <>
      <Section
        ruled
        title={title}
        actions={
          mode !== 'reminders' ? (
            <Button size="sm" variant="ghost" icon={CalendarPlus} onClick={openNewEvent}>
              New
            </Button>
          ) : data?.completed_activities?.length > 0 ? (
            <Badge tone="success">{data.completed_activities.length} done</Badge>
          ) : null
        }
      >
      {error ? (
        <div className="hv-alert hv-w-error" role="status">
          <span>{error}</span>
          <Button size="sm" onClick={() => load()}>Try again</Button>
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

          {mode !== 'reminders' && data.overdue_deadlines?.length > 0 && (
            <>
              <div className="hv-w-subhead hv-w-overdue">Overdue deadlines</div>
              <ListRows>
                {data.overdue_deadlines.slice(0, 3).map((item) => (
                  <ListRow
                    key={item.id}
                    compact
                    title={item.title}
                    meta={<time className="hv-w-overdue">{formatDate(item.occurrence_date, { timeZone: profile.user.timezone })}</time>}
                  />
                ))}
              </ListRows>
            </>
          )}

          {mode !== 'reminders' && (() => {
            const overdueIds = new Set((data.overdue_deadlines || []).map((item) => item.id));
            const uniqueUpcoming = (data.upcoming_deadlines || []).filter((item) => !overdueIds.has(item.id));
            if (!uniqueUpcoming.length) return null;
            return (
              <>
                <div className="hv-w-subhead">Upcoming deadlines</div>
                <ListRows>
                  {uniqueUpcoming.slice(0, 3).map((item) => (
                    <ListRow
                      key={item.id}
                      compact
                      title={item.title}
                      meta={<time>{formatDate(item.occurrence_date, { timeZone: profile.user.timezone })}</time>}
                    />
                  ))}
                </ListRows>
              </>
            );
          })()}

          <div className="hv-w-footer">
            <span />
            <Link to="/calendar" className="hv-w-link">
              View calendar <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </>
      )}
    </Section>
    <EventFormModal
      open={eventOpen}
      initialValues={eventInitial}
      saving={savingEvent}
      conflicts={eventConflicts}
      timeZone={profile.user.timezone}
      onClearConflicts={() => setEventConflicts([])}
      onClose={() => { setEventOpen(false); setEventConflicts([]); }}
      onSave={saveEvent}
    />
    </>
  );
}
