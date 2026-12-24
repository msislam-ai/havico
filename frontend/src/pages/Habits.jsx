import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Archive, Check, Flame, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localDateString, formatTaskDate } from '../utils/taskDates';
import { HABIT_ICONS } from '../utils/habitOptions';
import { notifyRewards } from '../utils/rewardToast';
import { Card } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import Section from '../components/ui/Section';
import { MetricStrip, Metric } from '../components/ui/MetricStrip';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import { ProgressBar } from '../components/ui/Progress';
import { ConfirmDialog } from '../components/ui/Modal';
import HabitFormModal from '../components/habits/HabitFormModal';
import HintBanner from '../components/ui/HintBanner';
import './Habits.css';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function monthDays(month) {
  const [year, value] = month.split('-').map(Number);
  const count = new Date(Date.UTC(year, value, 0)).getUTCDate();
  const firstOffset = new Date(Date.UTC(year, value - 1, 1)).getUTCDay();
  return [
    ...Array.from({ length: firstOffset }, (_, index) => ({ key: `blank-${index}` })),
    ...Array.from({ length: count }, (_, index) => ({
      date: `${month}-${String(index + 1).padStart(2, '0')}`,
    })),
  ];
}

function scheduleLabel(habit) {
  if (habit.frequency === 'daily') return 'Every day';
  if (habit.frequency === 'weekly') return `${habit.weekly_target} times per week`;
  return habit.target_days.map((day) => WEEKDAYS[day]).join(', ');
}

function HabitCard({ habit, todayHabit, busy, onEdit, onArchive, onDelete, onToggle }) {
  const Icon = HABIT_ICONS[habit.icon] || HABIT_ICONS.target;
  const isWeekly = habit.frequency === 'weekly';
  const weeklyDone = habit.stats?.current_week_completed || 0;
  return (
    <article
      id={`habit-${habit.id}`}
      className="hv-habit-card"
      style={{ '--habit-color': habit.color || 'var(--primary)' }}
    >
      <div className="hv-habit-card__top">
        <span className="hv-habit-card__icon"><Icon size={19} aria-hidden /></span>
        <div className="hv-habit-card__identity">
          <h3>{habit.name}</h3>
          <span>{scheduleLabel(habit)}{habit.category ? ` · ${habit.category}` : ''}</span>
        </div>
        {!habit.archived && todayHabit && (
          <Button
            variant={todayHabit.completed ? 'primary' : 'secondary'}
            icon={Check}
            size="sm"
            disabled={busy}
            onClick={() => onToggle(todayHabit)}
            aria-label={`${todayHabit.completed ? 'Undo' : 'Complete'} ${habit.name}`}
          >
            {todayHabit.completed ? 'Done' : 'Check in'}
          </Button>
        )}
      </div>
      {habit.description && <p className="hv-habit-card__description">{habit.description}</p>}
      <div className="hv-habit-card__stats">
        <div><strong><Flame size={14} aria-hidden />{habit.stats?.current_streak || 0}</strong><span>Current streak</span></div>
        <div><strong>{habit.stats?.longest_streak || 0}</strong><span>Best streak</span></div>
        <div><strong>{habit.stats?.total_completed_days || 0}</strong><span>Check-ins</span></div>
        <div><strong>{habit.stats?.completion_rate || 0}%</strong><span>Consistency</span></div>
      </div>
      {isWeekly && (
        <div className="hv-habit-card__weekly">
          <span>This week: {weeklyDone} / {habit.weekly_target}</span>
          <ProgressBar
            value={Math.min(weeklyDone, habit.weekly_target)}
            max={habit.weekly_target}
            size="sm"
            label={`${habit.name} weekly goal`}
          />
        </div>
      )}
      <div className="hv-habit-card__actions">
        {habit.archived ? (
          <Button size="sm" icon={RotateCcw} disabled={busy} onClick={() => onArchive(habit, false)}>Restore</Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" icon={Pencil} disabled={busy} onClick={() => onEdit(habit)}>Edit</Button>
            <Button size="sm" variant="ghost" icon={Archive} disabled={busy} onClick={() => onArchive(habit, true)}>Archive</Button>
          </>
        )}
        <Button size="sm" variant="ghost" icon={Trash2} disabled={busy} onClick={() => onDelete(habit)} aria-label={`Delete ${habit.name}`}>Delete</Button>
      </div>
    </article>
  );
}

export default function Habits() {
  const [searchParams] = useSearchParams();
  const { profile } = useAuth();
  const toast = useToast();
  const { user } = profile;
  const todayDate = localDateString(user.timezone);
  const [month, setMonth] = useState(todayDate.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [habits, setHabits] = useState(null);
  const [today, setToday] = useState(null);
  const [stats, setStats] = useState(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [habitData, todayData, statsData, historyData] = await Promise.all([
        api.get('/habits?include_archived=true'),
        api.get('/habits/today'),
        api.get(`/habits/stats?month=${month}`),
        api.get(`/habits/history?month=${month}`),
      ]);
      setHabits(habitData.habits);
      setToday(todayData);
      setStats(statsData);
      setHistory(historyData.check_ins);
    } catch (err) {
      setError(err);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const requestedId = searchParams.get('habit');
    if (!habits || !requestedId) return;
    const requestedHabit = habits.find((habit) => String(habit.id) === requestedId);
    if (requestedHabit) setShowArchived(Boolean(requestedHabit.archived));
  }, [habits, searchParams]);

  const statsById = useMemo(() => new Map((stats?.habits || []).map((habit) => [String(habit.id), habit])), [stats]);
  const todayById = useMemo(() => new Map((today?.habits || []).map((habit) => [String(habit.id), habit])), [today]);
  const habitById = useMemo(() => new Map((habits || []).map((habit) => [String(habit.id), habit])), [habits]);
  const checkInsByDate = useMemo(() => {
    const grouped = new Map();
    for (const item of history || []) grouped.set(item.log_date, [...(grouped.get(item.log_date) || []), item]);
    return grouped;
  }, [history]);
  const selectedHistory = checkInsByDate.get(selectedDate) || [];
  const days = monthDays(month);
  const activeCount = useMemo(() => (habits || []).filter((h) => !h.archived).length, [habits]);
  const archivedCount = useMemo(() => (habits || []).filter((h) => h.archived).length, [habits]);
  const visibleHabits = useMemo(() => (habits || []).filter((habit) => habit.archived === showArchived), [habits, showArchived]);

  useEffect(() => {
    const requestedId = searchParams.get('habit');
    if (!requestedId || !visibleHabits.some((habit) => String(habit.id) === requestedId)) return;
    document.getElementById(`habit-${requestedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [searchParams, visibleHabits]);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (habit) => {
    setEditing(habit);
    setFormOpen(true);
  };

  const saveHabit = async (data) => {
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/habits/${editing.id}`, data);
        toast.success('Habit updated.');
      } else {
        await api.post('/habits', data);
        toast.success('Habit created.');
      }
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleCheckIn = async (habit) => {
    setBusyId(habit.id);
    try {
      if (habit.completed) {
        await api.delete(`/habits/${habit.id}/check-ins/${today.date}`);
        toast.success('Check-in undone.');
      } else {
        const res = await api.post(`/habits/${habit.id}/check-ins`, { date: today.date });
        notifyRewards(toast, res?.rewards, 'Habit checked off.');
      }
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const archiveHabit = async (habit, archived) => {
    setBusyId(habit.id);
    try {
      await api.patch(`/habits/${habit.id}/archive`, { archived });
      toast.success(archived ? 'Habit archived. Its history is preserved.' : 'Habit restored.');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const deleteHabit = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      await api.delete(`/habits/${deleting.id}`);
      toast.success('Habit and its check-in history deleted.');
      setDeleting(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const undoHistory = async (item) => {
    setBusyId(item.habit_id);
    try {
      await api.delete(`/habits/${item.habit_id}/check-ins/${item.log_date}`);
      toast.success('Check-in removed.');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const progressMax = Math.max(1, ...(stats?.weekly_progress || []).map((day) => day.completed));
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Habits</h1>
          <p>Build consistency, one check-in at a time.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={openCreate}>Create habit</Button>
      </div>

      <HintBanner
        id="habits-intro"
        title="Rest days never break your streak"
        text="Habits are only counted on the days you schedule them. Archive paused habits to preserve their full history without cluttering Today."
      />

      {error ? (
        <Card>
          <EmptyState icon={AlertTriangle} title="Couldn't load your habits" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
        </Card>
      ) : !habits || !today || !stats || !history ? (
        <div className="hv-habit-page" aria-busy="true">
          <Skeleton height={80} />
          <Skeleton height={200} />
          <Skeleton height={240} />
        </div>
      ) : (
        <div className="hv-habit-page">
          <MetricStrip label="Habit overview">
            <Metric label="Today's progress" value={`${today.completed} / ${today.total}`} sub={`${today.completion_percentage}% complete`} tone={today.completion_percentage === 100 && today.total > 0 ? 'success' : 'primary'} />
            <Metric label="Active habits" value={stats.total_habits} />
            <Metric label="Total check-ins" value={stats.total_completed_days} />
            <Metric label="Overall consistency" value={`${stats.consistency}%`} />
          </MetricStrip>

          <Section
            title="Today's checklist"
            subtitle={today.habits.length ? `${today.completed} of ${today.total} scheduled habits complete` : 'Nothing scheduled for today'}
            ruled
            actions={today.habits.length ? (
              <div className="hv-habit-today-progress">
                <ProgressBar value={today.completion_percentage} max={100} tone="success" label="Today's habit completion" />
                <span className="hv-habit-today-progress__pct">{today.completion_percentage}%</span>
              </div>
            ) : null}
          >
            {today.habits.length ? (
              <div className="hv-habit-checklist">
                {today.habits.map((habit) => {
                  const Icon = HABIT_ICONS[habit.icon] || HABIT_ICONS.target;
                  return (
                    <article
                      key={habit.id}
                      className={`hv-habit-check ${habit.completed ? 'is-completed' : ''}`}
                      style={{ '--habit-color': habit.color || 'var(--primary)' }}
                    >
                      <button
                        type="button"
                        className="hv-habit-check__toggle"
                        aria-label={`${habit.completed ? 'Undo' : 'Complete'} ${habit.name}`}
                        aria-pressed={habit.completed}
                        disabled={busyId === habit.id}
                        onClick={() => toggleCheckIn(habit)}
                      >
                        {habit.completed && <Check size={14} aria-hidden />}
                      </button>
                      <span className="hv-habit-check__icon"><Icon size={18} aria-hidden /></span>
                      <div className="hv-habit-check__details">
                        <strong>{habit.name}</strong>
                        <span>{habit.frequency === 'weekly'
                          ? `${habit.week_completed} of ${habit.weekly_target} this week`
                          : habit.category || scheduleLabel(habit)}</span>
                      </div>
                      {habit.stats.current_streak > 0 && (
                        <Badge tone="warning"><Flame size={12} aria-hidden /> {habit.stats.current_streak} {habit.frequency === 'weekly' ? 'wk' : 'd'}</Badge>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon={Check}
                title="Nothing scheduled today"
                text="Add a daily, selected-day, or weekly habit to start tracking."
                action={<Button variant="primary" icon={Plus} onClick={openCreate}>Create a habit</Button>}
              />
            )}
          </Section>

          <Section
            title={showArchived ? 'Archived habits' : 'Your habits'}
            subtitle={`${visibleHabits.length} ${visibleHabits.length === 1 ? 'habit' : 'habits'}`}
            ruled
            actions={(
              <SegmentedTabs
                label="Habit collection"
                value={showArchived ? 'archived' : 'active'}
                onChange={(val) => setShowArchived(val === 'archived')}
                tabs={[
                  { value: 'active', label: 'Active', count: activeCount },
                  { value: 'archived', label: 'Archived', count: archivedCount },
                ]}
              />
            )}
          >
            {visibleHabits.length ? (
              <div className="hv-habit-grid">
                {visibleHabits.map((habit) => {
                  const details = statsById.get(String(habit.id)) || habit;
                  return (
                    <HabitCard
                      key={habit.id}
                      habit={{ ...habit, stats: details.stats }}
                      todayHabit={todayById.get(String(habit.id))}
                      busy={busyId === habit.id}
                      onEdit={openEdit}
                      onArchive={archiveHabit}
                      onDelete={setDeleting}
                      onToggle={toggleCheckIn}
                    />
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon={showArchived ? Archive : Flame}
                title={showArchived ? 'No archived habits' : 'No habits yet'}
                text={showArchived ? 'Habits you archive will be kept here with their history.' : 'Create your first habit and build a streak.'}
                action={!showArchived ? <Button variant="primary" icon={Plus} onClick={openCreate}>Create a habit</Button> : undefined}
              />
            )}
          </Section>

          <div className="hv-habit-insights">
            <Section title="Weekly progress" subtitle="Last 7 days" ruled>
              <div className="hv-habit-week-chart" role="img" aria-label="Daily habit check-ins over the last seven days">
                {stats.weekly_progress.map((day) => (
                  <div className="hv-habit-week-chart__item" key={day.date} title={`${day.completed} check-ins`}>
                    <strong>{day.completed}</strong>
                    <div className="hv-habit-week-chart__bar">
                      <span style={{ height: `${Math.max(4, (day.completed / progressMax) * 100)}%` }} />
                    </div>
                    <small>{new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day.date}T00:00:00Z`))}</small>
                  </div>
                ))}
              </div>
              <p className="hv-muted hv-habit-insight-note">Bars show completed check-ins per day. Weekly-goal streaks count consecutive weeks meeting their target.</p>
            </Section>

            <Section
              title="Best performing"
              ruled
              actions={(
                <Field
                  label="Month history"
                  className="hv-habit-month-picker"
                  type="month"
                  value={month}
                  onChange={(event) => {
                    setMonth(event.target.value);
                    setSelectedDate(`${event.target.value}-01`);
                  }}
                />
              )}
            >
              {stats.best_habits.length ? (
                <ol className="hv-habit-best-list">
                  {stats.best_habits.map((habit) => (
                    <li key={habit.id}>
                      <span><strong>{habit.name}</strong><small>{habit.stats.total_completed_days} check-ins</small></span>
                      <Badge tone="success">{habit.stats.completion_rate}%</Badge>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="hv-muted">Create a habit to see your consistency highlights.</p>
              )}
            </Section>
          </div>

          <Section
            title="Monthly history"
            subtitle="Choose a day to review or undo check-ins."
            ruled
            actions={<span className="hv-muted" style={{ fontSize: 'var(--t-sm)', fontWeight: 500 }}>{monthLabel}</span>}
          >
            <div className="hv-habit-history-grid">
              <div className="hv-habit-calendar" role="group" aria-label="Monthly habit completion calendar">
                {WEEKDAYS.map((day) => <span className="hv-habit-calendar__weekday" key={day}>{day}</span>)}
                {days.map((day) => {
                  if (!day.date) return <span className="hv-habit-calendar__blank" key={day.key} aria-hidden />;
                  const count = checkInsByDate.get(day.date)?.length || 0;
                  const cell = stats.monthly_heatmap.find((entry) => entry.date === day.date);
                  return (
                    <button
                      key={day.date}
                      type="button"
                      className={`hv-habit-calendar__day ${selectedDate === day.date ? 'is-selected' : ''} ${day.date === today.date ? 'is-today' : ''}`}
                      data-intensity={count === 0 ? 0 : count < 2 ? 1 : count < 4 ? 2 : 3}
                      aria-label={`${formatTaskDate(day.date)}, ${count} check-ins`}
                      aria-pressed={selectedDate === day.date}
                      title={cell?.scheduled ? `${cell.percentage}% of scheduled habits complete` : `${count} habit check-ins`}
                      onClick={() => setSelectedDate(day.date)}
                    >
                      <span>{Number(day.date.slice(-2))}</span>
                      {count > 0 && <i aria-hidden />}
                    </button>
                  );
                })}
              </div>
              <div className="hv-habit-history__selected">
                <h3>{formatTaskDate(selectedDate)}</h3>
                {selectedHistory.length ? (
                  <ul>
                    {selectedHistory.map((item) => (
                      <li key={item.id}>
                        <span className="hv-habit-history__entry">
                          <span style={{ backgroundColor: item.color || 'var(--primary)' }} />
                          <span>{item.name}</span>
                          {!habitById.has(String(item.habit_id)) && <Badge>Archived</Badge>}
                        </span>
                        <Button size="sm" variant="ghost" disabled={busyId === item.habit_id} onClick={() => undoHistory(item)}>Undo</Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="hv-muted" style={{ margin: 0, fontSize: 'var(--t-sm)' }}>No check-ins recorded for this day.</p>
                )}
              </div>
            </div>
          </Section>
        </div>
      )}

      <HabitFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        habit={editing}
        onSave={saveHabit}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title="Delete habit and history?"
        message={deleting ? `“${deleting.name}” and all of its check-in history will be permanently deleted. You can archive the habit instead to preserve its history.` : ''}
        confirmLabel="Delete habit"
        danger
        loading={busyId === deleting?.id}
        onConfirm={deleteHabit}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
