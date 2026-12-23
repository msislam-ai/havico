import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bell, BellOff, CalendarClock, Check, CheckCheck, ChevronDown, ChevronRight,
  Clock3, Pencil, Plus, Trash2, X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { NOTIFICATION_CATEGORIES } from '../components/notifications/NotificationPreferences';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import { ConfirmDialog } from '../components/ui/Modal';
import Section from '../components/ui/Section';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import HintBanner from '../components/ui/HintBanner';
import Skeleton from '../components/ui/Skeleton';
import './Notifications.css';

const CATEGORY_LABELS = {
  task: 'Task',
  event: 'Event',
  exam: 'Exam',
  goal: 'Goal',
  habit: 'Habit',
  project: 'Project',
  focus: 'Focus',
  general: 'General',
  schedule: 'Schedule',
  budget: 'Budget',
  system: 'System',
};

const RELATED_FEATURES = [
  ['task', 'Task', '/tasks', 'tasks', 'title'],
  ['event', 'Event', '/events', 'events', 'title'],
  ['exam', 'Exam', '/exams', 'exams', 'title'],
  ['goal', 'Goal', '/goals', 'goals', 'title'],
  ['habit', 'Habit', '/habits', 'habits', 'name'],
  ['project', 'Project', '/projects', 'projects', 'name'],
  ['focus', 'Focus session', '/focus-sessions/history?limit=50', 'sessions', 'title'],
];

const EMPTY_FORM = {
  title: '',
  message: '',
  category: 'general',
  related_type: '',
  related_id: '',
  scheduled_local: '',
  frequency: 'none',
  interval: '1',
  weekdays: [],
  ends_at: '',
};

function localInputDate(utcValue, timezone) {
  const date = new Date(`${String(utcValue).replace(' ', 'T')}Z`);
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function internalLink(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '/notifications';
}

function recurrenceLabel(recurrence) {
  if (!recurrence) return 'Once';
  return `${recurrence.frequency[0].toUpperCase()}${recurrence.frequency.slice(1)}${recurrence.interval > 1 ? ` · every ${recurrence.interval}` : ''}`;
}

function reminderForm(reminder, timezone) {
  return {
    title: reminder.title,
    message: reminder.message || '',
    category: reminder.category,
    related_type: reminder.related_type || '',
    related_id: reminder.related_id || '',
    scheduled_local: localInputDate(reminder.scheduled_at, timezone),
    frequency: reminder.recurrence?.frequency || 'none',
    interval: String(reminder.recurrence?.interval || 1),
    weekdays: reminder.recurrence?.weekdays || [],
    ends_at: reminder.recurrence?.ends_at || '',
  };
}

function ReminderForm({ initial, onSave, onCancel, saving }) {
  const toast = useToast();
  const [form, setForm] = useState(initial || EMPTY_FORM);
  const [relatedItems, setRelatedItems] = useState([]);
  const [loadingRelated, setLoadingRelated] = useState(false);

  useEffect(() => {
    if (!form.related_type) {
      setRelatedItems([]);
      return;
    }
    const feature = RELATED_FEATURES.find(([type]) => type === form.related_type);
    if (!feature) return;
    let active = true;
    setLoadingRelated(true);
    api.get(feature[2])
      .then((result) => {
        if (active) setRelatedItems(result[feature[3]] || []);
      })
      .catch((error) => {
        if (active) toast.error(error.message);
      })
      .finally(() => {
        if (active) setLoadingRelated(false);
      });
    return () => { active = false; };
  }, [form.related_type, toast]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    if (!form.scheduled_local) {
      toast.error('Choose a valid reminder date and time.');
      return;
    }
    const recurrence = form.frequency === 'none' ? null : {
      frequency: form.frequency,
      interval: Number(form.interval),
      ...(form.frequency === 'weekly' ? { weekdays: form.weekdays } : {}),
      ends_at: form.ends_at || null,
    };
    if (form.frequency === 'weekly' && !form.weekdays.length) {
      toast.error('Select at least one weekday.');
      return;
    }
    onSave({
      title: form.title.trim(),
      message: form.message.trim() || null,
      category: form.category,
      related_type: form.related_type || null,
      related_id: form.related_id || null,
      scheduled_at: form.scheduled_local,
      recurrence,
    });
  };

  const typeFeature = RELATED_FEATURES.find(([type]) => type === form.related_type);
  const lookupTitle = (item) => {
    if (item.title) return item.title;
    if (item.mode) return `${item.mode.replace('_', ' ')} session`;
    return `Item ${item.id}`;
  };

  return (
    <form className="hv-reminder-form" onSubmit={submit}>
      <div className="hv-reminder-form__heading">
        <h3>{initial ? 'Edit reminder' : 'Create reminder'}</h3>
        <Button size="sm" variant="ghost" icon={X} iconOnly aria-label="Close reminder form" onClick={onCancel} />
      </div>
      <div className="hv-form-grid">
        <Field label="Title" value={form.title} onChange={(event) => set({ title: event.target.value })} maxLength={200} required className="full" />
        <Field label="Message (optional)" as="textarea" value={form.message} onChange={(event) => set({ message: event.target.value })} maxLength={500} rows={2} className="full" />
        <Field label="Category" as="select" value={form.category} onChange={(event) => set({ category: event.target.value })}>
          {NOTIFICATION_CATEGORIES.map(([category, label]) => <option key={category} value={category}>{label}</option>)}
        </Field>
        <Field label="Deliver at" type="datetime-local" value={form.scheduled_local} onChange={(event) => set({ scheduled_local: event.target.value })} required />
        <Field label="Related feature (optional)" as="select" value={form.related_type} onChange={(event) => set({ related_type: event.target.value, related_id: '' })}>
          <option value="">None</option>
          {RELATED_FEATURES.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </Field>
        {form.related_type && (
          <Field label="Related item" as="select" value={form.related_id} onChange={(event) => set({ related_id: event.target.value })} required>
            <option value="">{loadingRelated ? 'Loading…' : 'Choose an item'}</option>
            {relatedItems.map((item) => <option key={item.id} value={item.id}>{lookupTitle(item)}</option>)}
            {form.related_id && !relatedItems.some((item) => String(item.id) === String(form.related_id)) && (
              <option value={form.related_id}>{typeFeature?.[1]} #{form.related_id}</option>
            )}
          </Field>
        )}
        <Field label="Repeat" as="select" value={form.frequency} onChange={(event) => set({ frequency: event.target.value })}>
          <option value="none">Does not repeat</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </Field>
        {form.frequency !== 'none' && (
          <>
            <Field label="Repeat every" type="number" min={1} max={365} value={form.interval} onChange={(event) => set({ interval: event.target.value })} required />
            <Field label="Repeat until (optional)" type="date" value={form.ends_at} onChange={(event) => set({ ends_at: event.target.value })} />
          </>
        )}
      </div>
      {form.frequency === 'weekly' && (
        <fieldset className="hv-reminder-weekdays">
          <legend>Repeat on</legend>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, value) => (
            <label key={day}>
              <input
                type="checkbox"
                checked={form.weekdays.includes(value)}
                onChange={(event) => set({
                  weekdays: event.target.checked
                    ? [...form.weekdays, value].sort()
                    : form.weekdays.filter((weekday) => weekday !== value),
                })}
              />
              {day}
            </label>
          ))}
        </fieldset>
      )}
      <div className="hv-reminder-form__actions">
        <Button type="button" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={saving}>{initial ? 'Save reminder' : 'Create reminder'}</Button>
      </div>
    </form>
  );
}

function NotificationsPane({ timezone }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [category, setCategory] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  const load = useCallback(async (cursor = null, append = false) => {
    if (append) setLoadingMore(true);
    else {
      setError(null);
      setItems(null);
    }
    try {
      const params = new URLSearchParams({ limit: '20' });
      if (cursor) params.set('cursor', cursor);
      if (category) params.set('category', category);
      if (unreadOnly) params.set('unread', 'true');
      const data = await api.get(`/notifications?${params}`);
      setItems((current) => append ? [...(current || []), ...data.notifications] : data.notifications);
      setNextCursor(data.next_cursor);
      setUnreadCount(data.unread_count);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingMore(false);
    }
  }, [category, unreadOnly]);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (item) => {
    try {
      await api.patch(`/notifications/${item.id}/read`);
      setItems((current) => current.map((row) => row.id === item.id ? { ...row, read_at: row.read_at || new Date().toISOString() } : row));
      setUnreadCount((count) => Math.max(0, count - (item.read_at ? 0 : 1)));
    } catch (err) {
      toast.error(err.message);
    }
  };

  const markAllRead = async () => {
    try {
      await api.patch('/notifications/read-all');
      setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() })));
      setUnreadCount(0);
      toast.success('All notifications marked as read.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const deleteNotification = async (item) => {
    try {
      await api.delete(`/notifications/${item.id}`);
      setItems((current) => current.filter((row) => row.id !== item.id));
      setUnreadCount((count) => Math.max(0, count - (item.read_at ? 0 : 1)));
    } catch (err) {
      toast.error(err.message);
    }
  };

  const deleteRead = async () => {
    try {
      await api.delete('/notifications/read');
      setDeleteConfirm(false);
      await load();
      toast.success('Read notifications deleted.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openItem = async (item) => {
    if (!item.read_at) await markRead(item);
    navigate(internalLink(item.link));
  };

  if (error) {
    return (
      <Section title="Inbox" ruled>
        <EmptyState
          title="Couldn't load notifications"
          text={error.message}
          action={<Button variant="primary" onClick={() => load()}>Try again</Button>}
        />
      </Section>
    );
  }

  return (
    <>
      <Section
        title="Inbox"
        subtitle={`${unreadCount} unread`}
        ruled
        actions={(
          <div className="hv-notifications-page__actions">
            <Button size="sm" variant="secondary" icon={CheckCheck} disabled={!unreadCount} onClick={markAllRead}>Mark all read</Button>
            <Button size="sm" variant="ghost" icon={Trash2} disabled={!items?.some((item) => item.read_at)} onClick={() => setDeleteConfirm(true)}>Delete read</Button>
          </div>
        )}
      >
        <div className="hv-notifications-page__filters">
          <Field label="Category" as="select" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Field>
          <label className="hv-row hv-notifications-page__unread">
            <span>Unread only</span>
            <span className="hv-switch">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(event) => setUnreadOnly(event.target.checked)}
                aria-label="Show unread notifications only"
              />
              <span />
            </span>
          </label>
        </div>

        {!items ? (
          <div aria-busy="true"><Skeleton height={280} /></div>
        ) : items.length ? (
          <ul className="hv-notifications-center-list">
            {items.map((item) => (
              <li key={item.id} className={item.read_at ? '' : 'is-unread'}>
                <button type="button" className="hv-notifications-center-item" onClick={() => openItem(item)}>
                  <span className="hv-notifications-center-item__top">
                    <strong>{item.title}</strong>
                    <Badge tone={item.read_at ? undefined : 'primary'}>{CATEGORY_LABELS[item.type] || item.type}</Badge>
                  </span>
                  {item.body && <span className="hv-notifications-center-item__body">{item.body}</span>}
                  <time dateTime={item.created_at}>
                    {new Date(item.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone })}
                  </time>
                </button>
                <div className="hv-notifications-center-item__actions">
                  {!item.read_at && (
                    <Button size="sm" variant="ghost" icon={Check} iconOnly aria-label={`Mark ${item.title} read`} onClick={() => markRead(item)} />
                  )}
                  <Button size="sm" variant="ghost" icon={Trash2} iconOnly aria-label={`Delete ${item.title}`} onClick={() => deleteNotification(item)} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Bell} title="You're all caught up" text="New reminders and notifications will appear here." />
        )}

        {nextCursor && (
          <div className="hv-notifications-page__load-more">
            <Button variant="secondary" icon={ChevronDown} loading={loadingMore} onClick={() => load(nextCursor, true)}>Load more</Button>
          </div>
        )}
      </Section>

      <ConfirmDialog
        open={deleteConfirm}
        title="Delete read notifications?"
        message="This permanently removes all read notifications from your inbox."
        confirmLabel="Delete read"
        danger
        onCancel={() => setDeleteConfirm(false)}
        onConfirm={deleteRead}
      />
    </>
  );
}

function RemindersPane({ timezone }) {
  const toast = useToast();
  const [reminders, setReminders] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('active');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    setReminders(null);
    try {
      const result = await api.get(`/notifications/reminders?status=${filter}`);
      setReminders(result.reminders);
    } catch (err) {
      setError(err);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (data) => {
    setSaving(true);
    try {
      if (form?.id) await api.patch(`/notifications/reminders/${form.id}`, data);
      else await api.post('/notifications/reminders', data);
      setForm(null);
      await load();
      toast.success(form?.id ? 'Reminder updated.' : 'Reminder created.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (reminder, status) => {
    try {
      await api.patch(`/notifications/reminders/${reminder.id}`, { status });
      await load();
      toast.success(status === 'paused' ? 'Reminder paused.' : 'Reminder resumed.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await api.delete(`/notifications/reminders/${deleting.id}`);
      setDeleting(null);
      await load();
      toast.success('Reminder cancelled.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <>
      <Section
        title="Reminders"
        subtitle="In-app delivery is always available. Browser push is optional."
        ruled
        actions={(
          <div className="hv-notifications-page__actions">
            <Field label="Reminder status" as="select" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="all">All reminders</option>
            </Field>
            <Button variant="primary" icon={Plus} onClick={() => setForm({ id: null, initial: EMPTY_FORM })}>New reminder</Button>
          </div>
        )}
      >
        {form && <ReminderForm key={form.id || 'new'} initial={form.initial} onSave={save} onCancel={() => setForm(null)} saving={saving} />}
        {error ? (
          <EmptyState
            title="Couldn't load reminders"
            text={error.message}
            action={<Button variant="primary" onClick={load}>Try again</Button>}
          />
        ) : !reminders ? (
          <div aria-busy="true"><Skeleton height={240} /></div>
        ) : reminders.length ? (
          <ul className="hv-reminders-list">
            {reminders.map((reminder) => (
              <li key={reminder.id} className={`hv-reminder-row is-${reminder.status}`}>
                <div className="hv-reminder-row__icon"><CalendarClock size={18} aria-hidden /></div>
                <div className="hv-reminder-row__main">
                  <strong>{reminder.title}</strong>
                  {reminder.message && <span>{reminder.message}</span>}
                  <div className="hv-reminder-row__meta">
                    <Badge>{CATEGORY_LABELS[reminder.category]}</Badge>
                    <span>
                      <Clock3 size={13} aria-hidden />{' '}
                      {new Date(`${String(reminder.scheduled_at).replace(' ', 'T')}Z`).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone })}
                    </span>
                    <span>{recurrenceLabel(reminder.recurrence)}</span>
                    <Badge tone={reminder.status === 'active' ? 'success' : undefined}>{reminder.status}</Badge>
                  </div>
                </div>
                <div className="hv-reminder-row__actions">
                  {['active', 'paused'].includes(reminder.status) && (
                    <>
                      <Button size="sm" variant="ghost" icon={Pencil} iconOnly aria-label={`Edit ${reminder.title}`} onClick={() => setForm({ id: reminder.id, initial: reminderForm(reminder, timezone) })} />
                      <Button size="sm" variant="ghost" icon={reminder.status === 'active' ? BellOff : Bell} iconOnly aria-label={`${reminder.status === 'active' ? 'Pause' : 'Resume'} ${reminder.title}`} onClick={() => setStatus(reminder, reminder.status === 'active' ? 'paused' : 'active')} />
                      <Button size="sm" variant="ghost" icon={X} iconOnly aria-label={`Cancel ${reminder.title}`} onClick={() => setDeleting(reminder)} />
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={CalendarClock}
            title="No reminders yet"
            text="Create a reminder for a task, event, goal, habit, project, exam, focus session or anything else."
            action={<Button variant="primary" icon={Plus} onClick={() => setForm({ id: null, initial: EMPTY_FORM })}>Create reminder</Button>}
          />
        )}
      </Section>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Cancel reminder?"
        message={`“${deleting?.title || ''}” will be cancelled. Previous reminder history remains in your notification inbox.`}
        confirmLabel="Cancel reminder"
        danger
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      />
    </>
  );
}

export default function Notifications() {
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'reminders' ? 'reminders' : 'inbox';
  const timezone = profile.user.timezone;
  const tabs = useMemo(() => [
    { value: 'inbox', label: 'Inbox' },
    { value: 'reminders', label: 'Reminders' },
  ], []);

  return (
    <div className="hv-notifications-page">
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Notification Center</h1>
          <p>Manage your notifications and scheduled reminders.</p>
        </div>
        <Link className="hv-btn hv-btn--secondary" to="/settings#notifications">
          Notification settings <ChevronRight size={16} aria-hidden />
        </Link>
      </div>

      <HintBanner
        id="notifications-intro"
        title="In-app reminders always work"
        text="Scheduled reminders appear in your inbox even when browser push is off. Customize categories and quiet hours anytime in Settings."
      />

      <SegmentedTabs
        className="hv-notifications-page__tabs"
        variant="underline"
        tabs={tabs}
        value={tab}
        onChange={(value) => setSearchParams(value === 'inbox' ? {} : { tab: value })}
        label="Notification center sections"
      />

      {tab === 'inbox' ? <NotificationsPane timezone={timezone} /> : <RemindersPane timezone={timezone} />}
    </div>
  );
}
