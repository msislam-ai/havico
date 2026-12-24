import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
  RefreshCw,
  Repeat2,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { firebaseMessagingConfigured } from '../services/firebase';
import { registerPushSubscription, removePushSubscription } from '../services/pushNotifications';
import {
  calendarDays,
  dateTimeInTimeZone,
  isCalendarDate,
  localToday,
  shiftCalendarDate,
  weekdayOf,
} from '../utils/calendar';
import { formatDate, formatTime } from '../utils/dateTime';
import Button from '../components/ui/Button';
import Field from '../components/ui/Field';
import Modal, { ConfirmDialog } from '../components/ui/Modal';
import Skeleton from '../components/ui/Skeleton';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import HintBanner from '../components/ui/HintBanner';
import AdvancedOptions from '../components/ui/AdvancedOptions';
import EventFormModal, { initialEventValues } from '../components/calendar/EventFormModal';
import './Calendar.css';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ROUTINE_CATEGORIES = ['study', 'university', 'work', 'exercise', 'personal', 'sleep', 'other'];
const REMINDERS = [
  { value: '', label: 'No reminder' },
  { value: '0', label: 'At start time' },
  { value: '5', label: '5 minutes before' },
  { value: '15', label: '15 minutes before' },
  { value: '30', label: '30 minutes before' },
  { value: '60', label: '1 hour before' },
  { value: '1440', label: '1 day before' },
];

function rangeFor(date, view) {
  const days = calendarDays(date, view);
  return { from: days[0], to: days[days.length - 1], days };
}

function dateLabel(date, options, timeZone) {
  if (options.day && document.documentElement.dataset.dateFormat !== 'locale') {
    return formatDate(date, { timeZone });
  }
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
}

function timeLabel(value, timeZone) {
  return formatTime(value, { timeZone });
}

const initialEvent = initialEventValues;

function initialRoutine(date) {
  return {
    title: '',
    category: 'personal',
    start_time: '09:00',
    end_time: '10:00',
    recurrence_unit: 'none',
    recurrence_interval: 1,
    target_days: [weekdayOf(date)],
    date,
    active_from: date,
    active_until: '',
    remind_before_min: '',
    notes: '',
  };
}

function eventItemDate(item, timeZone) {
  return dateTimeInTimeZone(item.starts_at, timeZone).date;
}

function itemOccursOnDay(item, day, timeZone) {
  const start = dateTimeInTimeZone(item.starts_at, timeZone);
  const end = item.ends_at ? dateTimeInTimeZone(item.ends_at, timeZone) : start;
  if (day < start.date || day > end.date) return false;
  if (day === end.date && end.date > start.date && end.time === '00:00') return false;
  return true;
}

function monthHeader(date, timeZone) {
  return dateLabel(`${date.slice(0, 7)}-15`, { month: 'long', year: 'numeric' }, timeZone);
}

function viewLabel(date, view, timeZone) {
  if (view === 'month') return monthHeader(date, timeZone);
  if (view === 'day') return dateLabel(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }, timeZone);
  const { from, to } = rangeFor(date, view === 'agenda' ? 'agenda' : 'week');
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${dateLabel(from, { month: 'short', day: 'numeric' }, timeZone)} – ${dateLabel(to, { day: 'numeric', year: 'numeric' }, timeZone)}`;
  }
  return `${dateLabel(from, { month: 'short', day: 'numeric', year: 'numeric' }, timeZone)} – ${dateLabel(to, { month: 'short', day: 'numeric', year: 'numeric' }, timeZone)}`;
}

function routinePayload(form, allowConflicts = false) {
  return {
    title: form.title,
    category: form.category,
    start_time: form.start_time,
    end_time: form.end_time,
    recurrence_unit: form.recurrence_unit,
    recurrence_interval: Number(form.recurrence_interval),
    target_days: form.target_days.map(Number),
    date: form.recurrence_unit === 'none' ? form.date : null,
    active_from: form.recurrence_unit === 'none' ? null : form.active_from,
    active_until: form.recurrence_unit === 'none' ? null : form.active_until || null,
    remind_before_min: form.remind_before_min === '' ? null : Number(form.remind_before_min),
    notes: form.notes.trim() || null,
    allow_conflicts: allowConflicts,
  };
}

function FormGrid({ children }) {
  return <div className="hv-calendar-form-grid">{children}</div>;
}

export default function Calendar() {
  const { profile } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const timeZone = profile.user.timezone;
  const [searchParams, setSearchParams] = useSearchParams();
  const [date, setDate] = useState(() => {
    const requested = searchParams.get('date');
    return isCalendarDate(requested) ? requested : localToday(timeZone);
  });
  const [view, setView] = useState('week');
  const range = useMemo(() => rangeFor(date, view), [date, view]);
  const [items, setItems] = useState([]);
  const requestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const [eventForm, setEventForm] = useState(null);
  const [routineForm, setRoutineForm] = useState(null);
  const [conflicts, setConflicts] = useState([]);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushGranted, setPushGranted] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'granted');

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.get(`/calendar?from=${range.from}&to=${range.to}`);
      if (currentRequest === requestId.current) setItems(result.items);
    } catch (err) {
      if (currentRequest === requestId.current) setError(err.message);
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const requested = searchParams.get('new');
    const requestedDate = searchParams.get('date');
    if (!requested && !requestedDate) return;
    const selectedDate = isCalendarDate(requestedDate) ? requestedDate : date;
    if (isCalendarDate(requestedDate) && requestedDate !== date) setDate(requestedDate);
    if (requested === 'routine') {
      setRoutineForm(initialRoutine(selectedDate));
      setEventForm(null);
      setModal({ kind: 'routine' });
    } else if (requested === 'event') {
      setEventForm(initialEvent(selectedDate));
      setRoutineForm(null);
      setModal({ kind: 'event' });
    }
    setSearchParams((current) => {
      current.delete('new');
      current.delete('date');
      return current;
    }, { replace: true });
  }, [date, searchParams, setSearchParams]);

  const visibleItems = useMemo(() => items.filter((item) => {
    return range.days.some((day) => itemOccursOnDay(item, day, timeZone));
  }), [items, range.days, timeZone]);

  const moveDate = (direction) => {
    if (view === 'month') {
      const year = Number(date.slice(0, 4));
      const month = Number(date.slice(5, 7)) - 1 + direction;
      const next = new Date(Date.UTC(year, month, 1));
      setDate(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(Number(date.slice(8, 10)), new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate())).padStart(2, '0')}`);
      return;
    }
    const amount = view === 'day' ? 1 : view === 'agenda' ? 14 : 7;
    setDate((current) => shiftCalendarDate(current, direction * amount));
  };

  const createEvent = () => {
    setConflicts([]);
    setEventForm(initialEvent(date));
    setRoutineForm(null);
    setModal({ kind: 'event' });
  };

  const createRoutine = () => {
    setConflicts([]);
    setRoutineForm(initialRoutine(date));
    setEventForm(null);
    setModal({ kind: 'routine' });
  };

  const openEvent = async (item) => {
    if (item.read_only) {
      if (item.kind === 'exam') navigate(`/exams/${item.source_id}`);
      else toast.info('Manage this deadline in Tasks.');
      return;
    }
    try {
      const { event } = await api.get(`/events/${item.source_id}`);
      const start = dateTimeInTimeZone(item.starts_at, timeZone);
      const end = dateTimeInTimeZone(item.ends_at, timeZone);
      const occurrenceValues = {
        title: item.title,
        description: item.description || '',
        location: item.location || '',
        category: item.category,
        color: item.color || event.color || '#6366f1',
        start_date: start.date,
        start_time: start.time,
        end_date: item.all_day ? shiftCalendarDate(end.date, -1) : end.date,
        end_time: end.time,
        all_day: item.all_day,
        remind_before_min: item.reminder_minutes == null ? '' : String(item.reminder_minutes),
      };
      const seriesValues = {
        title: event.title,
        description: event.description || '',
        location: event.location || '',
        category: event.category,
        color: event.color || '#6366f1',
        start_date: event.start_date,
        start_time: event.start_time,
        end_date: event.end_date,
        end_time: event.end_time,
        all_day: event.all_day,
        remind_before_min: event.remind_before_min == null ? '' : String(event.remind_before_min),
      };
      setEventForm({
        ...event,
        ...occurrenceValues,
        seriesValues,
        occurrenceValues,
        scope: event.recurrence === 'none' ? 'series' : 'occurrence',
        occurrence_date: item.occurrence_date,
      });
      setRoutineForm(null);
      setConflicts([]);
      setModal({ kind: 'event', item, editing: true });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openRoutine = async (item) => {
    if (item.kind !== 'routine') {
      await openEvent(item);
      return;
    }
    try {
      const { schedule } = await api.get(`/schedules/${item.source_id}`);
      setRoutineForm({
        ...schedule,
        remind_before_min: schedule.remind_before_min == null ? '' : String(schedule.remind_before_min),
        active_until: schedule.active_until || '',
        notes: schedule.notes || '',
      });
      setEventForm(null);
      setConflicts([]);
      setModal({ kind: 'routine', item, editing: true });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const saveEvent = async (payload) => {
    setSaving(true);
    try {
      if (modal.editing) await api.patch(`/events/${modal.item.source_id}`, payload);
      else await api.post('/events', payload);
      toast.success(modal.editing ? 'Event updated.' : 'Event created.');
      setModal(null);
      setConflicts([]);
      await load();
    } catch (err) {
      if (err.code === 'CONFLICT' && err.conflicts?.length) {
        setConflicts(err.conflicts);
      } else {
        toast.error(err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const saveRoutine = async (allowConflicts = false) => {
    if (!routineForm) return;
    setSaving(true);
    try {
      const payload = routinePayload(routineForm, allowConflicts);
      if (modal.editing) await api.patch(`/schedules/${modal.item.source_id}`, payload);
      else await api.post('/schedules', payload);
      toast.success(modal.editing ? 'Routine updated.' : 'Routine created.');
      setModal(null);
      setConflicts([]);
      await load();
    } catch (err) {
      if (err.code === 'CONFLICT' && err.conflicts?.length) {
        setConflicts(err.conflicts);
      } else {
        toast.error(err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.item.kind === 'routine') {
        await api.delete(`/schedules/${deleteTarget.item.source_id}`);
      } else {
        const query = deleteTarget.scope === 'occurrence'
          ? `?scope=occurrence&occurrence_date=${deleteTarget.item.occurrence_date}`
          : '';
        await api.delete(`/events/${deleteTarget.item.source_id}${query}`);
      }
      toast.success(deleteTarget.scope === 'occurrence' ? 'Event occurrence removed.' : 'Calendar item deleted.');
      setDeleteTarget(null);
      setModal(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeleting(false);
    }
  };

  const markRoutine = async (item, status) => {
    try {
      if (status === 'scheduled') {
        await api.delete(`/schedules/${item.source_id}/occurrences/${item.occurrence_date}`);
      } else {
        await api.post(`/schedules/${item.source_id}/occurrences/${item.occurrence_date}`, { status });
      }
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const togglePush = async () => {
    setPushBusy(true);
    try {
      if (pushGranted) {
        await removePushSubscription();
        setPushGranted(false);
        toast.success('Push reminders disabled on this browser.');
      } else {
        await registerPushSubscription();
        setPushGranted(true);
        toast.success('Push reminders enabled on this browser.');
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPushBusy(false);
    }
  };

  const today = localToday(timeZone);
  const dayItems = (day) => visibleItems
    .filter((item) => itemOccursOnDay(item, day, timeZone))
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));

  const itemCard = (item, compact = false) => {
    const completed = item.status === 'completed' || item.status === 'ready';
    const dateForItem = eventItemDate(item, timeZone);
    return (
      <article
        key={item.id}
        className={`hv-calendar-item ${compact ? 'is-compact' : ''} ${completed ? 'is-completed' : ''} ${item.kind === 'task' || item.kind === 'exam' ? 'is-deadline' : ''}`}
        style={{ '--calendar-item-color': item.color || 'var(--primary)' }}
      >
        <button className="hv-calendar-item__open" onClick={() => openRoutine(item)} aria-label={`${item.title}, ${item.kind}`}>
          <span className="hv-calendar-item__title">{item.title}</span>
          <span className="hv-calendar-item__time">
            {item.all_day ? 'All day' : timeLabel(item.starts_at, timeZone)}
          </span>
          {!compact && item.location && <span className="hv-calendar-item__location">{item.location}</span>}
        </button>
        {item.kind === 'routine' && dateForItem <= today && (
          <button
            className={`hv-calendar-item__check ${item.status === 'completed' ? 'is-done' : ''}`}
            onClick={() => markRoutine(item, item.status === 'completed' ? 'scheduled' : 'completed')}
            aria-label={item.status === 'completed' ? `Undo completion of ${item.title}` : `Mark ${item.title} complete`}
            title={item.status === 'completed' ? 'Undo completion' : 'Mark complete'}
          >
            {item.status === 'completed' ? '✓' : ''}
          </button>
        )}
      </article>
    );
  };

  const changeForm = (setter, key, value) => setter((current) => ({ ...current, [key]: value }));
  const toggleWeekday = (setter, key, day) => setter((current) => ({
    ...current,
    [key]: current[key].includes(day) ? current[key].filter((value) => value !== day) : [...current[key], day].sort(),
  }));
  const deleteFromForm = () => {
    if (!modal?.editing) return;
    setDeleteTarget({
      item: modal.item,
      scope: modal.item.kind === 'routine' || eventForm?.scope === 'series' ? 'series' : 'occurrence',
    });
  };

  return (
    <div className="hv-calendar-page">
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Smart Scheduler</h1>
          <p>Plan your events, routines and deadlines in one place.</p>
        </div>
        <div className="hv-calendar-head-actions">
          <Button
            variant="secondary"
            icon={Bell}
            loading={pushBusy}
            disabled={!firebaseMessagingConfigured}
            title={!firebaseMessagingConfigured ? 'Push messaging is not configured for this deployment.' : ''}
            onClick={togglePush}
          >
            {pushGranted ? 'Disable push reminders' : 'Enable push reminders'}
          </Button>
          <Button variant="secondary" icon={Repeat2} onClick={createRoutine}>Add routine</Button>
          <Button variant="primary" icon={Plus} onClick={createEvent}>Add event</Button>
        </div>
      </div>

      <HintBanner
        id="calendar-intro"
        title="Events and routines together"
        text="Switch between Day, Week, Month, and Agenda views anytime. Recurring events can be edited for a single occurrence or the entire series."
      />

      <div className="hv-calendar-surface">
        <div className="hv-calendar-toolbar">
          <div className="hv-calendar-toolbar__nav">
            <Button size="sm" icon={ChevronLeft} aria-label="Previous period" onClick={() => moveDate(-1)} />
            <Button size="sm" onClick={() => setDate(today)}>Today</Button>
            <Button size="sm" icon={ChevronRight} aria-label="Next period" onClick={() => moveDate(1)} />
            <h2>{viewLabel(date, view, timeZone)}</h2>
          </div>
          <div className="hv-calendar-toolbar__controls">
            <Field
              label="Jump to date"
              type="date"
              value={date}
              onChange={(event) => isCalendarDate(event.target.value) && setDate(event.target.value)}
            />
            <SegmentedTabs
              label="Calendar view"
              value={view}
              onChange={setView}
              tabs={[
                { value: 'day', label: 'Day' },
                { value: 'week', label: 'Week' },
                { value: 'month', label: 'Month' },
                { value: 'agenda', label: 'Agenda', icon: List },
              ]}
            />
          </div>
        </div>

          {error ? (
            <div className="hv-calendar-error" role="alert">
              <p>{error}</p>
              <Button size="sm" icon={RefreshCw} onClick={load}>Try again</Button>
            </div>
          ) : loading ? (
            <div className="hv-calendar-loading" aria-busy="true">
              {Array.from({ length: view === 'month' ? 6 : 3 }, (_, index) => <Skeleton key={index} height={view === 'month' ? 108 : 76} />)}
            </div>
          ) : view === 'agenda' || view === 'day' ? (
            <div className="hv-calendar-agenda">
              {range.days.map((day) => {
                const events = dayItems(day);
                return (
                  <section key={day} className={`hv-calendar-agenda__day ${day === today ? 'is-today' : ''}`}>
                    <h3>
                      <span>{dateLabel(day, { weekday: 'short' }, timeZone)}</span>
                      <strong>{dateLabel(day, { month: 'short', day: 'numeric' }, timeZone)}</strong>
                    </h3>
                    <div className="hv-calendar-agenda__items">
                      {events.length ? events.map((item) => itemCard(item)) : <p className="hv-calendar-empty-day">Nothing scheduled</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className={`hv-calendar-grid ${view === 'month' ? 'is-month' : 'is-week'}`}>
              {WEEKDAY_SHORT.map((day) => <div key={day} className="hv-calendar-grid__weekday">{day}</div>)}
              {range.days.map((day) => {
                const outsideMonth = view === 'month' && day.slice(0, 7) !== date.slice(0, 7);
                const events = dayItems(day);
                return (
                  <section
                    key={day}
                    className={`hv-calendar-grid__day ${day === today ? 'is-today' : ''} ${outsideMonth ? 'is-outside' : ''}`}
                    aria-label={`${dateLabel(day, { weekday: 'long', month: 'long', day: 'numeric' }, timeZone)}, ${events.length} items`}
                  >
                    <button className="hv-calendar-grid__date" onClick={() => setDate(day)}>
                      <time dateTime={day}>{Number(day.slice(8, 10))}</time>
                    </button>
                    <div className="hv-calendar-grid__items">
                      {events.slice(0, view === 'month' ? 3 : 8).map((item) => itemCard(item, view === 'month'))}
                      {events.length > (view === 'month' ? 3 : 8) && (
                        <span className="hv-calendar-grid__more">+{events.length - (view === 'month' ? 3 : 8)} more</span>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
      </div>

      {modal?.kind === 'event' && eventForm && (
        <EventFormModal
          open
          initialValues={eventForm}
          editing={Boolean(modal.editing)}
          saving={saving}
          conflicts={conflicts}
          timeZone={timeZone}
          onClearConflicts={() => setConflicts([])}
          onClose={() => { setModal(null); setConflicts([]); }}
          onSave={saveEvent}
          onDelete={modal.editing ? deleteFromForm : undefined}
        />
      )}

      {modal?.kind === 'routine' && routineForm && (() => {
        const routineAdvCount = (
          (routineForm.category && routineForm.category !== 'personal' ? 1 : 0)
          + (Number(routineForm.recurrence_interval) > 1 ? 1 : 0)
          + (routineForm.active_until ? 1 : 0)
          + (routineForm.remind_before_min !== '' && routineForm.remind_before_min != null ? 1 : 0)
          + ((routineForm.notes || '').trim() ? 1 : 0)
        );
        return (
          <Modal
            open
            className="hv-calendar-modal"
            title={modal.editing ? 'Edit routine' : 'Add routine'}
            onClose={() => { setModal(null); setConflicts([]); }}
            actions={
              <>
                {modal.editing && <Button variant="danger" icon={Trash2} onClick={deleteFromForm}>Delete</Button>}
                <Button onClick={() => { setModal(null); setConflicts([]); }}>Cancel</Button>
                <Button variant="primary" type="submit" form="hv-routine-form" loading={saving}>
                  {modal.editing ? 'Save changes' : 'Create routine'}
                </Button>
              </>
            }
          >
            <form id="hv-routine-form" className="hv-calendar-form" onSubmit={(event) => { event.preventDefault(); saveRoutine(); }}>
              <FormGrid>
                <Field
                  className="full"
                  label="Title"
                  placeholder="e.g. Morning workout, Deep study"
                  value={routineForm.title}
                  maxLength={200}
                  required
                  onChange={(event) => changeForm(setRoutineForm, 'title', event.target.value)}
                />
                <Field label="Start time" type="time" value={routineForm.start_time} required onChange={(event) => changeForm(setRoutineForm, 'start_time', event.target.value)} />
                <Field label="End time" type="time" value={routineForm.end_time} required onChange={(event) => changeForm(setRoutineForm, 'end_time', event.target.value)} />
                <Field label="Repeat" as="select" value={routineForm.recurrence_unit} onChange={(event) => changeForm(setRoutineForm, 'recurrence_unit', event.target.value)}>
                  <option value="none">One time</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </Field>
                {routineForm.recurrence_unit === 'none' ? (
                  <Field label="Date" type="date" value={routineForm.date || ''} required onChange={(event) => changeForm(setRoutineForm, 'date', event.target.value)} />
                ) : (
                  <Field label="Starts on" type="date" value={routineForm.active_from || ''} required onChange={(event) => changeForm(setRoutineForm, 'active_from', event.target.value)} />
                )}
                {routineForm.recurrence_unit === 'weekly' && (
                  <div className="hv-calendar-weekdays full" role="group" aria-label="Routine weekdays">
                    {WEEKDAY_SHORT.map((day, index) => (
                      <label key={day}>
                        <input
                          type="checkbox"
                          checked={routineForm.target_days.includes(index)}
                          onChange={() => toggleWeekday(setRoutineForm, 'target_days', index)}
                        />
                        {day}
                      </label>
                    ))}
                  </div>
                )}
              </FormGrid>
              <AdvancedOptions defaultOpen={Boolean(modal.editing && routineAdvCount > 0)} summary={routineAdvCount > 0 ? `${routineAdvCount} set` : 'Category, interval, reminder, notes'}>
                <FormGrid>
                  <Field label="Category" as="select" value={routineForm.category} onChange={(event) => changeForm(setRoutineForm, 'category', event.target.value)}>
                    {ROUTINE_CATEGORIES.map((category) => <option key={category} value={category}>{category[0].toUpperCase() + category.slice(1)}</option>)}
                  </Field>
                  <Field label="Reminder" as="select" value={routineForm.remind_before_min ?? ''} onChange={(event) => changeForm(setRoutineForm, 'remind_before_min', event.target.value)}>
                    {REMINDERS.map((reminder) => <option key={reminder.value} value={reminder.value}>{reminder.label}</option>)}
                  </Field>
                  {routineForm.recurrence_unit !== 'none' && (
                    <>
                      <Field label="Ends on" type="date" value={routineForm.active_until || ''} onChange={(event) => changeForm(setRoutineForm, 'active_until', event.target.value)} />
                      <Field label="Repeat every" type="number" min="1" max="366" value={routineForm.recurrence_interval} onChange={(event) => changeForm(setRoutineForm, 'recurrence_interval', event.target.value)} />
                    </>
                  )}
                  <Field label="Notes" as="textarea" className="full" placeholder="Optional routine details" rows={2} value={routineForm.notes || ''} maxLength={500} onChange={(event) => changeForm(setRoutineForm, 'notes', event.target.value)} />
                </FormGrid>
              </AdvancedOptions>
              {conflicts.length > 0 && (
                <div className="hv-calendar-conflicts" role="alert">
                  <strong>This overlaps another scheduled item.</strong>
                  <ul>{conflicts.slice(0, 4).map((item) => <li key={`${item.occurrence_id}:${item.with_id}`}>{item.title} · {timeLabel(item.starts_at, timeZone)}</li>)}</ul>
                  <div>
                    <Button size="sm" type="button" onClick={() => setConflicts([])}>Change routine</Button>
                    <Button size="sm" variant="primary" type="button" loading={saving} onClick={() => saveRoutine(true)}>Save anyway</Button>
                  </div>
                </div>
              )}
            </form>
          </Modal>
        );
      })()}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete calendar item?"
        message={deleteTarget?.scope === 'occurrence'
          ? 'Remove only this occurrence. The rest of the recurring event will stay on your calendar.'
          : 'This permanently deletes the event or routine and its future reminders.'}
        confirmLabel="Delete"
        danger
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
