import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarDays, CheckCircle2, Clock3 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localDateString, formatTaskDate } from '../utils/taskDates';
import { formatTime } from '../utils/dateTime';
import Section from '../components/ui/Section';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import HintBanner from '../components/ui/HintBanner';
import { ConfirmDialog } from '../components/ui/Modal';
import './SmartPlanner.css';

function localTime(value, timeZone) {
  return formatTime(value, { timeZone });
}

function priorityTone(priority) {
  return priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' : undefined;
}

export default function SmartPlanner() {
  const { profile } = useAuth();
  const toast = useToast();
  const timeZone = profile.user.timezone;
  const [date, setDate] = useState(() => localDateString(timeZone));
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [pendingPlans, setPendingPlans] = useState([]);
  const [conflicts, setConflicts] = useState([]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api.get(`/planner?date=${encodeURIComponent(date)}`);
      setData(result);
      setSelected(result.suggestions.map((suggestion) => suggestion.task_id));
    } catch (loadError) {
      setError(loadError);
    }
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);

  const scheduledItems = useMemo(() => data?.scheduled_items || [], [data]);
  const deadlines = useMemo(() => data?.deadlines || [], [data]);

  const approve = async (allowConflicts = false) => {
    const plans = allowConflicts
      ? pendingPlans
      : (data?.suggestions || [])
          .filter((suggestion) => selected.includes(suggestion.task_id))
          .map(({ task_id, start_time, end_time }) => ({ task_id, start_time, end_time }));
    if (!plans.length) return;
    setBusy(true);
    try {
      const result = await api.post('/planner/approve', { date, plans, allow_conflicts: allowConflicts });
      setConflictOpen(false);
      setPendingPlans([]);
      toast.success(`${result.scheduled.length} task${result.scheduled.length === 1 ? '' : 's'} added to your schedule.`);
      await load();
    } catch (requestError) {
      if (requestError.requiresConfirmation && !allowConflicts) {
        setPendingPlans(plans);
        setConflicts(requestError.conflicts || []);
        setConflictOpen(true);
      } else {
        toast.error(requestError.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleSuggestion = (taskId) => {
    setSelected((current) =>
      current.includes(taskId)
        ? current.filter((id) => id !== taskId)
        : [...current, taskId]
    );
  };

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Smart Daily Planner</h1>
          <p>Find open time around your schedule and choose which tasks to add.</p>
        </div>
        <Field label="Planning date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </div>

      <HintBanner
        id="smart-planner-intro"
        title="How the daily planner works"
        text="Open tasks with estimates or deadlines are slotted around your events and routines. Approve only the suggestions you want added to your schedule."
      />

      {error ? (
        <EmptyState icon={AlertTriangle} title="Couldn't load the planner" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
      ) : !data ? (
        <div className="hv-planner-grid" aria-busy="true">
          <Skeleton height={220} />
          <Skeleton height={220} />
        </div>
      ) : (
        <div className="hv-planner-grid">
          <Section ruled title="Schedule and deadlines">
            <h3 className="hv-planner-section-title">Scheduled items</h3>
            {scheduledItems.length ? (
              <ul className="hv-planner-list">
                {scheduledItems.map((item) => (
                  <li key={item.id}>
                    <span className="hv-planner-list__time">
                      {item.all_day ? 'All day' : `${localTime(item.starts_at, timeZone)}–${localTime(item.ends_at, timeZone)}`}
                    </span>
                    <span>{item.title}</span>
                    <Badge>{item.kind === 'routine' ? 'Routine' : item.kind === 'exam' ? 'Exam' : 'Event'}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hv-muted">No events or routines on this date.</p>
            )}

            <h3 className="hv-planner-section-title">Today&apos;s tasks</h3>
            {data.today_tasks.length ? (
              <ul className="hv-planner-list">
                {data.today_tasks.map((task) => (
                  <li key={task.id}>
                    <span>{task.title}</span>
                    <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>
                    {task.status === 'completed' && <CheckCircle2 size={16} aria-label="Completed" />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hv-muted">No tasks are due on this date.</p>
            )}

            <h3 className="hv-planner-section-title">Upcoming deadlines</h3>
            {deadlines.length ? (
              <ul className="hv-planner-list">
                {deadlines.slice(0, 8).map((deadline) => (
                  <li key={deadline.id}>
                    <span>{deadline.title}</span>
                    <time dateTime={deadline.due_date}>{formatTaskDate(deadline.due_date, timeZone)}</time>
                    <Badge tone={priorityTone(deadline.priority)}>{deadline.kind === 'exam' ? 'Exam' : deadline.priority}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hv-muted">No upcoming deadlines in the next week.</p>
            )}
          </Section>

          <Section
            ruled
            title="Available time and suggestions"
            subtitle="Open slots exclude scheduled events, routines, and exams. Nothing is added until you approve it."
          >
            {data.available_slots.length ? (
              <ul className="hv-planner-slots">
                {data.available_slots.map((slot) => (
                  <li key={`${slot.start_time}-${slot.end_time}`}>
                    <Clock3 size={15} aria-hidden />
                    <strong>{slot.start_time}–{slot.end_time}</strong>
                    <span>{slot.duration_min} min available</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hv-muted">No open time remains on this date.</p>
            )}

            <h3 className="hv-planner-section-title">Tasks that fit</h3>
            {data.suggestions.length ? (
              <>
                <ul className="hv-planner-suggestions">
                  {data.suggestions.map((suggestion) => (
                    <li key={suggestion.task_id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected.includes(suggestion.task_id)}
                          onChange={() => toggleSuggestion(suggestion.task_id)}
                        />
                        <span className="hv-planner-suggestions__title">{suggestion.title}</span>
                      </label>
                      <div className="hv-planner-suggestions__meta">
                        <Badge tone={priorityTone(suggestion.priority)}>{suggestion.priority}</Badge>
                        <span>{suggestion.start_time}–{suggestion.end_time} · {suggestion.duration_min} min</span>
                        <span>{suggestion.duration_source === 'task_estimate' ? 'Task estimate' : `Focus default (${data.default_duration_min} min)`}</span>
                        {suggestion.due_date && <time dateTime={suggestion.due_date}>Due {formatTaskDate(suggestion.due_date, timeZone)}</time>}
                      </div>
                    </li>
                  ))}
                </ul>
                <Button variant="primary" onClick={() => approve()} loading={busy} disabled={!selected.length}>
                  Approve selected suggestions
                </Button>
              </>
            ) : (
              <EmptyState
                compact
                icon={CalendarDays}
                title="No task suggestions fit"
                text="Add time estimates to tasks or make more time available in your schedule."
              />
            )}
          </Section>
        </div>
      )}

      <ConfirmDialog
        open={conflictOpen}
        title="Schedule conflict detected"
        message={`${conflicts.map((item) => item.title).filter(Boolean).join(', ') || 'A suggested task overlaps an existing item.'} Continue and add the selected tasks anyway?`}
        confirmLabel="Add anyway"
        loading={busy}
        onConfirm={() => approve(true)}
        onCancel={() => {
          setConflictOpen(false);
          setPendingPlans([]);
        }}
      />
    </>
  );
}
