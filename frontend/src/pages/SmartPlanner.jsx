import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  Flame,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../services/api';
import { localDateString, formatTaskDate } from '../utils/taskDates';
import { formatTime } from '../utils/dateTime';
import { notifyRewards } from '../utils/rewardToast';
import Section from '../components/ui/Section';
import { Metric, MetricStrip } from '../components/ui/MetricStrip';
import { ProgressBar } from '../components/ui/Progress';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import Modal, { ConfirmDialog } from '../components/ui/Modal';
import './SmartPlanner.css';

function localTime(value, timeZone) {
  return formatTime(value, { timeZone });
}

function addDaysIso(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatMinutes(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
}

function priorityTone(priority) {
  return priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' : undefined;
}

export default function SmartPlanner() {
  const { profile } = useAuth();
  const toast = useToast();
  const timeZone = profile.user.timezone;
  const todayStr = useMemo(() => localDateString(timeZone), [timeZone]);
  const tomorrowStr = useMemo(() => addDaysIso(todayStr, 1), [todayStr]);

  const [date, setDate] = useState(() => localDateString(timeZone));
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  // Progressive disclosure panels
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefsDraft, setPrefsDraft] = useState({ start_time: '08:00', end_time: '22:00', max_daily_min: 360, break_min: 5 });
  const [showDeferred, setShowDeferred] = useState(false);

  // Conflict confirmation modal
  const [conflictOpen, setConflictOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [conflicts, setConflicts] = useState([]);

  // Reschedule / edit-time modal
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleDraft, setRescheduleDraft] = useState({ date: '', start_time: '', end_time: '' });

  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    else setRefreshing(true);
    try {
      const result = await api.get(`/planner?date=${encodeURIComponent(date)}`);
      if (requestId !== requestIdRef.current) return;
      setData(result);
      setError(null);
      setSelected((prev) => {
        const available = new Set(result.suggestions.map((s) => s.task_id));
        const kept = prev.filter((id) => available.has(id));
        return silent && kept.length ? kept : result.suggestions.map((s) => s.task_id);
      });
      if (result.preferences) {
        setPrefsDraft({
          start_time: result.preferences.start_time,
          end_time: result.preferences.end_time,
          max_daily_min: result.preferences.max_daily_min,
          break_min: result.preferences.break_min,
        });
      }
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(loadError);
    } finally {
      if (requestId === requestIdRef.current) setRefreshing(false);
    }
  }, [date]);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(
      ['/tasks', '/habits', '/goals', '/projects', '/events', '/schedules', '/exams', '/planner', '/users/me/preferences', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const scheduledItems = useMemo(() => data?.scheduled_items || [], [data]);
  const habitsToday = useMemo(() => data?.habits_today || [], [data]);
  const suggestions = useMemo(() => data?.suggestions || [], [data]);
  const overflowTasks = useMemo(() => data?.overflow_tasks || [], [data]);
  const rejectedItems = useMemo(() => data?.rejected_items || [], [data]);
  const deadlines = useMemo(() => data?.deadlines || [], [data]);
  const workload = data?.workload;
  const topFocus = data?.top_focus;

  const habitsDoneCount = habitsToday.filter((h) => h.completed).length;

  const approvePlans = async (plans, allowConflicts = false) => {
    if (!plans.length) return;
    setBusy(true);
    try {
      const result = await api.post('/planner/approve', { date, plans, allow_conflicts: allowConflicts });
      setConflictOpen(false);
      setPendingAction(null);
      toast.success(
        result.scheduled.length === 1
          ? 'Task added to your schedule.'
          : `${result.scheduled.length} tasks added to your schedule.`
      );
      await load({ silent: true });
    } catch (requestError) {
      if (requestError.requiresConfirmation && !allowConflicts) {
        setPendingAction({ type: 'approve', plans });
        setConflicts(requestError.conflicts || []);
        setConflictOpen(true);
      } else {
        toast.error(requestError.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const approveSelected = () => {
    const plans = suggestions
      .filter((s) => selected.includes(s.task_id))
      .map(({ task_id, start_time, end_time }) => ({ task_id, start_time, end_time }));
    approvePlans(plans);
  };

  const approveTopThree = () => {
    const plans = suggestions
      .slice(0, 3)
      .map(({ task_id, start_time, end_time }) => ({ task_id, start_time, end_time }));
    approvePlans(plans);
  };

  const rejectItem = async (itemKey, title) => {
    setBusyKey(itemKey);
    try {
      await api.post('/planner/decisions', {
        date,
        item_key: itemKey,
        decision: 'rejected',
        reason: 'Skipped for this day',
      });
      toast.success(`Skipped "${title}" for today.`);
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const restoreItem = async (itemKey) => {
    setBusyKey(itemKey);
    try {
      await api.delete(`/planner/decisions?date=${encodeURIComponent(date)}&item_key=${encodeURIComponent(itemKey)}`);
      toast.success('Restored to planning.');
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const postponeTask = async (taskId, title) => {
    const targetDate = addDaysIso(date, 1);
    setBusyKey(`postpone:${taskId}`);
    try {
      await api.post('/planner/postpone', { task_id: taskId, from_date: date, to_date: targetDate });
      toast.success(`Moved "${title}" to ${formatTaskDate(targetDate, timeZone)}.`);
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const changePriority = async (taskId, priority) => {
    setBusyKey(`prio:${taskId}`);
    try {
      await api.patch(`/tasks/${taskId}`, { priority });
      toast.success(`Priority set to ${priority}.`);
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const completeTask = async (taskId, title) => {
    setBusyKey(`done:${taskId}`);
    try {
      const res = await api.patch(`/tasks/${taskId}/status`, { status: 'completed' });
      notifyRewards(toast, res?.rewards, `Completed "${title}".`);
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleHabit = async (habit) => {
    setBusyKey(`habit:${habit.id}`);
    try {
      if (habit.completed) {
        await api.delete(`/habits/${habit.id}/check-ins/${date}`);
        toast.success('Check-in undone.');
      } else {
        const res = await api.post(`/habits/${habit.id}/check-ins`, { date });
        notifyRewards(toast, res?.rewards, `Completed "${habit.name}".`);
      }
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const removeScheduleBlock = async (scheduleId) => {
    setBusyKey(`rm:${scheduleId}`);
    try {
      await api.delete(`/planner/schedules/${scheduleId}`);
      toast.success('Removed from schedule. Task kept in your list.');
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const openReschedule = (target) => {
    setRescheduleTarget(target);
    setRescheduleDraft({
      date: target.date || date,
      start_time: target.start_time,
      end_time: target.end_time,
    });
  };

  const submitReschedule = async (allowConflicts = false) => {
    if (!rescheduleTarget) return;
    setBusy(true);
    try {
      if (rescheduleTarget.mode === 'existing') {
        await api.patch(`/planner/schedules/${rescheduleTarget.schedule_id}/reschedule`, {
          ...rescheduleDraft,
          allow_conflicts: allowConflicts,
        });
        toast.success('Schedule block moved.');
      } else {
        await api.post('/planner/approve', {
          date: rescheduleDraft.date,
          allow_conflicts: allowConflicts,
          plans: [{
            task_id: rescheduleTarget.task_id,
            start_time: rescheduleDraft.start_time,
            end_time: rescheduleDraft.end_time,
          }],
        });
        toast.success('Task scheduled.');
      }
      setConflictOpen(false);
      setPendingAction(null);
      setRescheduleTarget(null);
      await load({ silent: true });
    } catch (err) {
      if (err.requiresConfirmation && !allowConflicts) {
        setPendingAction({ type: 'reschedule' });
        setConflicts(err.conflicts || []);
        setConflictOpen(true);
      } else {
        toast.error(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const savePreferences = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.patch('/planner/preferences', {
        start_time: prefsDraft.start_time,
        end_time: prefsDraft.end_time,
        max_daily_min: Number(prefsDraft.max_daily_min),
        break_min: Number(prefsDraft.break_min),
      });
      setPrefsOpen(false);
      toast.success('Planning hours updated.');
      await load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleSuggestion = (taskId) => {
    setSelected((current) =>
      current.includes(taskId) ? current.filter((id) => id !== taskId) : [...current, taskId]
    );
  };

  const deferredCount = overflowTasks.length + rejectedItems.length;

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Smart Daily Planner</h1>
          <p>Automatic daily plan built around your priorities, deadlines, habits, and open hours.</p>
        </div>
        <div className="hv-planner-head-controls">
          <div className="hv-planner-date-quick" role="group" aria-label="Quick date">
            <Button size="sm" variant={date === todayStr ? 'primary' : 'secondary'} onClick={() => setDate(todayStr)}>
              Today
            </Button>
            <Button size="sm" variant={date === tomorrowStr ? 'primary' : 'secondary'} onClick={() => setDate(tomorrowStr)}>
              Tomorrow
            </Button>
          </div>
          <Field
            label="Date"
            type="date"
            min={todayStr}
            value={date}
            onChange={(event) => event.target.value && setDate(event.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            icon={RefreshCw}
            loading={refreshing}
            onClick={() => load({ silent: true })}
          >
            Regenerate
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={SlidersHorizontal}
            aria-expanded={prefsOpen}
            onClick={() => setPrefsOpen((open) => !open)}
          >
            Hours
          </Button>
        </div>
      </div>

      {prefsOpen && (
        <form className="hv-planner-prefs" onSubmit={savePreferences}>
          <Field
            label="Day starts"
            type="time"
            value={prefsDraft.start_time}
            onChange={(e) => setPrefsDraft((d) => ({ ...d, start_time: e.target.value }))}
          />
          <Field
            label="Day ends"
            type="time"
            value={prefsDraft.end_time}
            onChange={(e) => setPrefsDraft((d) => ({ ...d, end_time: e.target.value }))}
          />
          <Field
            label="Daily task cap (min)"
            type="number"
            min={60}
            max={840}
            step={30}
            value={prefsDraft.max_daily_min}
            onChange={(e) => setPrefsDraft((d) => ({ ...d, max_daily_min: e.target.value }))}
          />
          <Field
            label="Break between tasks (min)"
            type="number"
            min={0}
            max={30}
            step={5}
            value={prefsDraft.break_min}
            onChange={(e) => setPrefsDraft((d) => ({ ...d, break_min: e.target.value }))}
          />
          <div className="hv-planner-prefs__actions">
            <Button size="sm" variant="primary" type="submit" loading={busy}>Save hours</Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setPrefsOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}

      {error ? (
        <EmptyState
          icon={AlertTriangle}
          title="Couldn't load the planner"
          text={error.message}
          action={<Button variant="primary" onClick={() => load()}>Try again</Button>}
        />
      ) : !data ? (
        <div className="hv-planner-grid" aria-busy="true">
          <Skeleton height={220} />
          <Skeleton height={220} />
        </div>
      ) : (
        <>
          <MetricStrip label="Daily planning overview">
            <Metric
              label="Open time"
              value={formatMinutes(workload?.open_minutes || 0)}
              sub={`${data.preferences.start_time}–${data.preferences.end_time} window`}
            />
            <Metric
              label="Planned load"
              value={formatMinutes(workload?.total_task_minutes || 0)}
              tone={workload?.is_overloaded ? 'warning' : undefined}
              sub={
                <>
                  {workload?.is_overloaded
                    ? 'Day looks full — consider postponing low-priority work'
                    : `of ${formatMinutes(workload?.max_daily_min || 360)} comfortable cap`}
                  <div className="hv-daily-metric__bar">
                    <ProgressBar
                      value={workload?.utilization_percent || 0}
                      size="sm"
                      tone={workload?.is_overloaded ? 'warning' : undefined}
                      label="Daily task workload"
                    />
                  </div>
                </>
              }
            />
            <Metric
              label="Scheduled"
              value={scheduledItems.length}
              sub={`${formatMinutes(workload?.fixed_minutes || 0)} commitments`}
            />
            <Metric
              label="Habits today"
              value={habitsToday.length ? `${habitsDoneCount} / ${habitsToday.length}` : '—'}
              tone={habitsToday.length > 0 && habitsDoneCount === habitsToday.length ? 'success' : undefined}
              sub={habitsToday.length ? `${habitsToday.length - habitsDoneCount} remaining` : 'No habits scheduled'}
            />
          </MetricStrip>

          {topFocus && (
            <div className="hv-planner-focus" role="region" aria-label="Recommended first step">
              <div className="hv-planner-focus__copy">
                <div className="hv-planner-focus__eyebrow">
                  <Sparkles size={13} aria-hidden /> Start here
                </div>
                <strong>{topFocus.title}</strong>
                <span className="hv-muted">
                  {topFocus.start_time ? `${topFocus.start_time}–${topFocus.end_time} · ` : ''}
                  {topFocus.reason}
                </span>
              </div>
              <div className="hv-planner-focus__actions">
                {topFocus.kind === 'task' ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busy}
                      onClick={() => approvePlans([{
                        task_id: topFocus.id,
                        start_time: topFocus.start_time,
                        end_time: topFocus.end_time,
                      }])}
                    >
                      Schedule now
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Check}
                      disabled={busyKey === `done:${topFocus.id}`}
                      onClick={() => completeTask(topFocus.id, topFocus.title)}
                    >
                      Done
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    icon={Check}
                    disabled={busyKey === `habit:${topFocus.id}`}
                    onClick={() => {
                      const habit = habitsToday.find((h) => h.id === topFocus.id);
                      if (habit) toggleHabit(habit);
                    }}
                  >
                    Mark habit done
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="hv-planner-grid" style={{ marginTop: 16 }}>
            <Section
              ruled
              title="Your schedule"
              subtitle="Accepted blocks and commitments stay protected when you regenerate."
            >
              {scheduledItems.length ? (
                <ul className="hv-planner-list">
                  {scheduledItems.map((item) => {
                    const isTaskBlock = item.kind === 'routine' && Boolean(item.task_id) && item.recurrence === 'none';
                    const startShort = localTime(item.starts_at, timeZone);
                    const endShort = localTime(item.ends_at, timeZone);
                    return (
                      <li key={item.id} className={item.status === 'completed' ? 'is-done' : undefined}>
                        <span className="hv-planner-list__time">
                          {item.all_day ? 'All day' : `${startShort}–${endShort}`}
                        </span>
                        <span className="hv-planner-list__title">{item.title}</span>
                        <Badge tone={item.kind === 'exam' ? 'warning' : isTaskBlock ? 'primary' : undefined}>
                          {isTaskBlock ? 'Task' : item.kind === 'routine' ? 'Routine' : item.kind === 'exam' ? 'Exam' : 'Event'}
                        </Badge>
                        {item.status === 'completed' && <CheckCircle2 size={15} aria-label="Completed" />}
                        {isTaskBlock && item.status !== 'completed' && (
                          <div className="hv-planner-row-actions">
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={Check}
                              iconOnly
                              title="Complete task"
                              aria-label={`Complete ${item.title}`}
                              disabled={busyKey === `done:${item.task_id}`}
                              onClick={() => completeTask(item.task_id, item.title)}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={Clock3}
                              iconOnly
                              title="Reschedule"
                              aria-label={`Reschedule ${item.title}`}
                              onClick={() => openReschedule({
                                mode: 'existing',
                                schedule_id: item.source_id,
                                title: item.title,
                                date: item.occurrence_date || date,
                                start_time: startShort.slice(0, 5),
                                end_time: endShort.slice(0, 5),
                              })}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={ArrowRight}
                              iconOnly
                              title="Postpone to tomorrow"
                              aria-label={`Postpone ${item.title} to tomorrow`}
                              disabled={busyKey === `postpone:${item.task_id}`}
                              onClick={() => postponeTask(item.task_id, item.title)}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={Trash2}
                              iconOnly
                              title="Remove from schedule"
                              aria-label={`Remove ${item.title} from schedule`}
                              disabled={busyKey === `rm:${item.source_id}`}
                              onClick={() => removeScheduleBlock(item.source_id)}
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="hv-muted">Nothing fixed on this date yet.</p>
              )}

              <h3 className="hv-planner-section-title">Habits for {date === todayStr ? 'today' : formatTaskDate(date, timeZone)}</h3>
              {habitsToday.length ? (
                <ul className="hv-planner-list">
                  {habitsToday.map((habit) => (
                    <li key={habit.id} className={habit.completed ? 'is-done' : undefined}>
                      <button
                        type="button"
                        className={`hv-habit-dot-btn ${habit.completed ? 'is-done' : ''}`}
                        disabled={busyKey === `habit:${habit.id}` || date > todayStr}
                        onClick={() => toggleHabit(habit)}
                        aria-pressed={habit.completed}
                        aria-label={`${habit.completed ? 'Undo' : 'Complete'} ${habit.name}`}
                      >
                        {habit.completed && <Check size={13} aria-hidden />}
                      </button>
                      <span className="hv-planner-list__title">
                        {habit.name}
                        <small className="hv-planner-list__sub">{habit.reason}</small>
                      </span>
                      {!habit.completed && (habit.missed_last_scheduled || habit.at_risk) ? (
                        <Badge tone="warning">Missed</Badge>
                      ) : habit.stats?.current_streak > 0 ? (
                        <span className="hv-habit-streak">
                          <Flame size={12} aria-hidden />
                          {habit.stats.current_streak}
                          {habit.frequency === 'weekly' ? 'w' : 'd'}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-muted">No habits scheduled for this day.</p>
              )}

              <h3 className="hv-planner-section-title">Upcoming deadlines</h3>
              {deadlines.length ? (
                <ul className="hv-planner-list">
                  {deadlines.slice(0, 6).map((deadline) => (
                    <li key={deadline.id}>
                      <span className="hv-planner-list__title">{deadline.title}</span>
                      <time dateTime={deadline.due_date}>{formatTaskDate(deadline.due_date, timeZone)}</time>
                      <Badge tone={deadline.overdue ? 'danger' : priorityTone(deadline.priority)}>
                        {deadline.overdue ? 'Overdue' : deadline.kind === 'exam' ? 'Exam' : deadline.priority}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-muted">No upcoming deadlines in the next week.</p>
              )}
            </Section>

            <Section
              ruled
              title="Suggested plan"
              subtitle={`Includes ${data.preferences.break_min}-min breaks between tasks. Nothing is added until you approve it.`}
              actions={
                suggestions.length > 1 ? (
                  <Button size="sm" variant="secondary" loading={busy} onClick={approveTopThree}>
                    Accept top {Math.min(3, suggestions.length)}
                  </Button>
                ) : null
              }
            >
              {suggestions.length ? (
                <>
                  <ul className="hv-planner-suggestions">
                    {suggestions.map((suggestion) => (
                      <li key={suggestion.task_id}>
                        <div className="hv-planner-suggestions__head">
                          <label>
                            <input
                              type="checkbox"
                              checked={selected.includes(suggestion.task_id)}
                              onChange={() => toggleSuggestion(suggestion.task_id)}
                            />
                            <span className="hv-planner-suggestions__title">{suggestion.title}</span>
                          </label>
                          <select
                            className="hv-planner-prio-select"
                            aria-label={`Priority for ${suggestion.title}`}
                            value={suggestion.priority}
                            disabled={busyKey === `prio:${suggestion.task_id}`}
                            onChange={(e) => changePriority(suggestion.task_id, e.target.value)}
                          >
                            <option value="urgent">Urgent</option>
                            <option value="high">High</option>
                            <option value="medium">Medium</option>
                            <option value="low">Low</option>
                          </select>
                        </div>

                        <div className="hv-planner-suggestions__reason">{suggestion.reason}</div>

                        <div className="hv-planner-suggestions__meta">
                          <Badge tone={suggestion.overdue ? 'danger' : priorityTone(suggestion.priority)}>
                            {suggestion.start_time}–{suggestion.end_time}
                          </Badge>
                          <span>{suggestion.duration_min} min</span>
                          {suggestion.break_after_min > 0 && <span>+{suggestion.break_after_min}m break</span>}
                          {suggestion.due_date && (
                            <time dateTime={suggestion.due_date}>
                              {suggestion.overdue ? 'Was due ' : 'Due '}{formatTaskDate(suggestion.due_date, timeZone)}
                            </time>
                          )}
                        </div>

                        <div className="hv-planner-suggestions__actions">
                          <Button
                            size="sm"
                            variant="primary"
                            loading={busy}
                            onClick={() => approvePlans([{
                              task_id: suggestion.task_id,
                              start_time: suggestion.start_time,
                              end_time: suggestion.end_time,
                            }])}
                          >
                            Schedule
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={Clock3}
                            onClick={() => openReschedule({
                              mode: 'suggestion',
                              task_id: suggestion.task_id,
                              title: suggestion.title,
                              date,
                              start_time: suggestion.start_time,
                              end_time: suggestion.end_time,
                            })}
                          >
                            Edit time
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={ArrowRight}
                            disabled={busyKey === `postpone:${suggestion.task_id}`}
                            onClick={() => postponeTask(suggestion.task_id, suggestion.title)}
                          >
                            Tomorrow
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={Check}
                            disabled={busyKey === `done:${suggestion.task_id}`}
                            onClick={() => completeTask(suggestion.task_id, suggestion.title)}
                          >
                            Done
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={X}
                            iconOnly
                            title="Skip for today"
                            aria-label={`Skip ${suggestion.title} for today`}
                            disabled={busyKey === `task:${suggestion.task_id}`}
                            onClick={() => rejectItem(`task:${suggestion.task_id}`, suggestion.title)}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="hv-planner-bulk">
                    <Button variant="primary" onClick={approveSelected} loading={busy} disabled={!selected.length}>
                      Approve selected ({selected.length})
                    </Button>
                    <span className="hv-muted" style={{ fontSize: 12 }}>
                      {data.available_slots.length} open slot{data.available_slots.length === 1 ? '' : 's'} remaining
                    </span>
                  </div>
                </>
              ) : (
                <EmptyState
                  compact
                  icon={CalendarDays}
                  title="Your plan is clear"
                  text={
                    workload?.open_minutes < 15
                      ? 'No open time remains in your planning hours today.'
                      : 'All fitting tasks are already scheduled, completed, or skipped.'
                  }
                />
              )}

              {deferredCount > 0 && (
                <div className="hv-planner-deferred">
                  <button
                    type="button"
                    className="hv-planner-deferred__toggle"
                    aria-expanded={showDeferred}
                    onClick={() => setShowDeferred((v) => !v)}
                  >
                    <span>Deferred &amp; skipped ({deferredCount})</span>
                    <span>{showDeferred ? 'Hide' : 'Show'}</span>
                  </button>
                  {showDeferred && (
                    <ul className="hv-planner-list">
                      {overflowTasks.map((task) => (
                        <li key={`ov-${task.task_id}`}>
                          <span className="hv-planner-list__title">
                            {task.title}
                            <small className="hv-planner-list__sub">{task.defer_reason}</small>
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={ArrowRight}
                            onClick={() => postponeTask(task.task_id, task.title)}
                          >
                            Tomorrow
                          </Button>
                        </li>
                      ))}
                      {rejectedItems.map((item) => (
                        <li key={`rej-${item.item_key}`}>
                          <span className="hv-planner-list__title">
                            {item.title}
                            <small className="hv-planner-list__sub">{item.reason}</small>
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={RotateCcw}
                            disabled={busyKey === item.item_key}
                            onClick={() => restoreItem(item.item_key)}
                          >
                            Restore
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Section>
          </div>
        </>
      )}

      <Modal
        open={Boolean(rescheduleTarget)}
        title={rescheduleTarget ? `Schedule "${rescheduleTarget.title}"` : 'Reschedule'}
        onClose={() => setRescheduleTarget(null)}
      >
        <div className="hv-planner-modal-fields">
          <Field
            label="Date"
            type="date"
            min={todayStr}
            value={rescheduleDraft.date}
            onChange={(e) => setRescheduleDraft((d) => ({ ...d, date: e.target.value }))}
          />
          <Field
            label="Start time"
            type="time"
            value={rescheduleDraft.start_time}
            onChange={(e) => setRescheduleDraft((d) => ({ ...d, start_time: e.target.value }))}
          />
          <Field
            label="End time"
            type="time"
            value={rescheduleDraft.end_time}
            onChange={(e) => setRescheduleDraft((d) => ({ ...d, end_time: e.target.value }))}
          />
          <div className="hv-planner-prefs__actions">
            <Button variant="primary" loading={busy} onClick={() => submitReschedule(false)}>
              Save time
            </Button>
            <Button variant="ghost" onClick={() => setRescheduleTarget(null)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={conflictOpen}
        title="Schedule conflict detected"
        message={`${conflicts.map((item) => item.title).filter(Boolean).join(', ') || 'This time overlaps an existing scheduled item.'} Save it anyway?`}
        confirmLabel="Schedule anyway"
        loading={busy}
        onConfirm={() => {
          if (pendingAction?.type === 'reschedule') submitReschedule(true);
          else if (pendingAction?.plans) approvePlans(pendingAction.plans, true);
        }}
        onCancel={() => {
          setConflictOpen(false);
          setPendingAction(null);
        }}
      />
    </>
  );
}
