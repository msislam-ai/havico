import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Archive, Check, Flame, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localDateString, formatTaskDate } from '../utils/taskDates';
import { HABIT_ICONS } from '../utils/habitOptions';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import HabitFormModal from '../components/habits/HabitFormModal';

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
  return (
    <article id={`habit-${habit.id}`} className="hv-habit-card" style={{ '--habit-color': habit.color || 'var(--primary)' }}>
      <div className="hv-habit-card__top">
        <span className="hv-habit-card__icon"><Icon size={20} aria-hidden /></span>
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
        <div><Flame size={15} aria-hidden /><strong>{habit.stats?.current_streak || 0}</strong><span>current streak</span></div>
        <div><strong>{habit.stats?.longest_streak || 0}</strong><span>best streak</span></div>
        <div><strong>{habit.stats?.total_completed_days || 0}</strong><span>completed days</span></div>
        <div><strong>{habit.stats?.completion_rate || 0}%</strong><span>consistency</span></div>
      </div>
      {isWeekly && (
        <div className="hv-habit-card__weekly">
          <span>This week: {habit.stats?.current_week_completed || 0} / {habit.weekly_target}</span>
          <div className="hv-task-progress" role="progressbar" aria-label={`${habit.name} weekly goal`} aria-valuemin={0} aria-valuemax={habit.weekly_target} aria-valuenow={Math.min(habit.stats?.current_week_completed || 0, habit.weekly_target)}>
            <span style={{ width: `${Math.min(100, ((habit.stats?.current_week_completed || 0) / habit.weekly_target) * 100)}%` }} />
          </div>
        </div>
      )}
      <div className="hv-habit-card__actions">
        {habit.archived ? (
          <Button size="sm" icon={RotateCcw} disabled={busy} onClick={() => onArchive(habit, false)}>Restore</Button>
        ) : (
          <>
            <Button size="sm" icon={Pencil} disabled={busy} onClick={() => onEdit(habit)}>Edit</Button>
            <Button size="sm" icon={Archive} disabled={busy} onClick={() => onArchive(habit, true)}>Archive</Button>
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
      if (habit.completed) await api.delete(`/habits/${habit.id}/check-ins/${today.date}`);
      else await api.post(`/habits/${habit.id}/check-ins`, { date: today.date });
      toast.success(habit.completed ? 'Check-in undone.' : 'Habit checked off.');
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

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1>Habits</h1>
          <p>Build consistency, one check-in at a time.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={openCreate}>Create habit</Button>
      </div>

      {error ? (
        <Card>
          <EmptyState icon={AlertTriangle} title="Couldn't load your habits" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
        </Card>
      ) : !habits || !today || !stats || !history ? (
        <div className="hv-habit-page" aria-busy="true">
          <div className="hv-habit-summary">{[0, 1, 2, 3].map((n) => <Card key={n}><CardBody><Skeleton height={48} /></CardBody></Card>)}</div>
          <Skeleton height={220} />
          <Skeleton height={260} />
        </div>
      ) : (
        <div className="hv-habit-page">
          <div className="hv-habit-summary" role="group" aria-label="Habit overview">
            <Card><CardBody><strong>{today.completed}<span> / {today.total}</span></strong><span>Today's progress</span></CardBody></Card>
            <Card><CardBody><strong>{stats.total_habits}</strong><span>Active habits</span></CardBody></Card>
            <Card><CardBody><strong>{stats.total_completed_days}</strong><span>Total check-ins</span></CardBody></Card>
            <Card><CardBody><strong>{stats.consistency}%</strong><span>Overall consistency</span></CardBody></Card>
          </div>

          <Card className="hv-habit-today">
            <CardHeader>
              <div><h2>Today's checklist</h2><p>{today.completion_percentage}% complete</p></div>
              <div className="hv-habit-today__progress" role="progressbar" aria-label="Today's habit completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={today.completion_percentage}>
                <span style={{ width: `${today.completion_percentage}%` }} />
              </div>
            </CardHeader>
            <CardBody>
              {today.habits.length ? (
                <div className="hv-habit-checklist">
                  {today.habits.map((habit) => {
                    const Icon = HABIT_ICONS[habit.icon] || HABIT_ICONS.target;
                    return (
                      <article key={habit.id} className={`hv-habit-check ${habit.completed ? 'is-completed' : ''}`}>
                        <button
                          type="button"
                          className="hv-habit-check__toggle"
                          style={{ '--habit-color': habit.color || 'var(--primary)' }}
                          aria-label={`${habit.completed ? 'Undo' : 'Complete'} ${habit.name}`}
                          aria-pressed={habit.completed}
                          disabled={busyId === habit.id}
                          onClick={() => toggleCheckIn(habit)}
                        >
                          {habit.completed && <Check size={16} aria-hidden />}
                        </button>
                        <Icon size={19} style={{ color: habit.color || undefined }} aria-hidden />
                        <div className="hv-habit-check__details">
                          <strong>{habit.name}</strong>
                          <span>{habit.frequency === 'weekly'
                            ? `${habit.week_completed} of ${habit.weekly_target} this week`
                            : habit.category || scheduleLabel(habit)}</span>
                        </div>
                        {habit.stats.current_streak > 0 && (
                          <Badge><Flame size={13} aria-hidden /> {habit.stats.current_streak} {habit.frequency === 'weekly' ? 'week' : 'day'} streak</Badge>
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <EmptyState icon={Check} title="Nothing scheduled today" text="Add a daily, selected-day, or weekly habit to start tracking." action={<Button variant="primary" icon={Plus} onClick={openCreate}>Create a habit</Button>} />
              )}
            </CardBody>
          </Card>

          <section className="hv-habit-section">
            <div className="hv-habit-section__heading">
              <div><h2>{showArchived ? 'Archived habits' : 'Your habits'}</h2><p>{visibleHabits.length} {visibleHabits.length === 1 ? 'habit' : 'habits'}</p></div>
              <Button onClick={() => setShowArchived((value) => !value)}>{showArchived ? 'Show active' : 'Show archived'}</Button>
            </div>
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
              <Card><CardBody><EmptyState
                icon={showArchived ? Archive : Flame}
                title={showArchived ? 'No archived habits' : 'No habits yet'}
                text={showArchived ? 'Habits you archive will be kept here with their history.' : 'Create your first habit and build a streak.'}
                action={!showArchived ? <Button variant="primary" icon={Plus} onClick={openCreate}>Create a habit</Button> : undefined}
              /></CardBody></Card>
            )}
          </section>

          <div className="hv-habit-insights">
            <Card>
              <CardHeader><h2>Weekly progress</h2></CardHeader>
              <CardBody>
                <div className="hv-habit-week-chart" role="img" aria-label="Daily habit check-ins over the last seven days">
                  {stats.weekly_progress.map((day) => (
                    <div className="hv-habit-week-chart__item" key={day.date} title={`${day.completed} check-ins`}>
                      <strong>{day.completed}</strong>
                      <div><span style={{ height: `${Math.max(4, (day.completed / progressMax) * 100)}%` }} /></div>
                      <small>{new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day.date}T00:00:00Z`))}</small>
                    </div>
                  ))}
                </div>
                <p className="hv-muted hv-habit-insight-note">Bars show completed habit check-ins per day. Weekly-goal streaks count consecutive weeks meeting their target.</p>
              </CardBody>
            </Card>
            <Card>
              <CardHeader>
                <h2>Best performing</h2>
                <Field label="Month history" className="hv-habit-month-picker" type="month" value={month} onChange={(event) => {
                  setMonth(event.target.value);
                  setSelectedDate(`${event.target.value}-01`);
                }} />
              </CardHeader>
              <CardBody>
                {stats.best_habits.length ? (
                  <ol className="hv-habit-best-list">
                    {stats.best_habits.map((habit) => (
                      <li key={habit.id}>
                        <span><strong>{habit.name}</strong><small>{habit.stats.total_completed_days} check-ins</small></span>
                        <Badge tone="success">{habit.stats.completion_rate}%</Badge>
                      </li>
                    ))}
                  </ol>
                ) : <p className="hv-muted">Create a habit to see your consistency highlights.</p>}
              </CardBody>
            </Card>
          </div>

          <Card className="hv-habit-history">
            <CardHeader>
              <div><h2>Monthly history</h2><p>Choose a day to see its check-ins.</p></div>
              <strong>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))}</strong>
            </CardHeader>
            <CardBody>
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
                          {item.name}
                          {!habitById.has(String(item.habit_id)) && <Badge>Archived</Badge>}
                        </span>
                        <Button size="sm" variant="ghost" disabled={busyId === item.habit_id} onClick={() => undoHistory(item)}>Undo</Button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="hv-muted">No check-ins recorded for this day.</p>}
              </div>
            </CardBody>
          </Card>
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
