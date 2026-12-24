import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, Flame, Plus } from 'lucide-react';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Section from '../ui/Section';
import { ListRow, ListRows } from '../ui/ListRow';
import { ProgressBar } from '../ui/Progress';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import HabitFormModal from './HabitFormModal';
import { HABIT_ICONS } from '../../utils/habitOptions';
import { notifyRewards } from '../../utils/rewardToast';

export default function HabitsWidget() {
  const toast = useToast();
  const [today, setToday] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const next = await api.get('/habits/today');
      if (requestId !== requestIdRef.current) return;
      setToday(next);
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(['/habits', '/dashboard', '/users/me/preferences', '/users/me'], () => load({ silent: true }));
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const toggle = async (habit) => {
    setBusyId(habit.id);
    try {
      if (habit.completed) {
        await api.delete(`/habits/${habit.id}/check-ins/${today.date}`);
      } else {
        const res = await api.post(`/habits/${habit.id}/check-ins`, { date: today.date });
        notifyRewards(toast, res?.rewards);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const createHabit = async (data) => {
    setSaving(true);
    try {
      await api.post('/habits', data);
      setFormOpen(false);
      toast.success('Habit created.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Section
        ruled
        title="Today's habits"
        subtitle={today ? `${today.completed} of ${today.total} completed` : undefined}
        actions={
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setFormOpen(true)}>
            Add
          </Button>
        }
      >
        {error ? (
          <EmptyState
            compact
            icon={AlertTriangle}
            title="Couldn't load habits"
            text={error.message}
            action={<Button variant="primary" size="sm" onClick={() => load()}>Try again</Button>}
          />
        ) : !today ? (
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton height={8} />
            <Skeleton height={28} />
            <Skeleton height={28} />
          </div>
        ) : (
          <>
            {today.total > 0 && (
              <ProgressBar value={today.completion_percentage} tone="success" label="Today's habit completion" />
            )}
            {today.habits.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {today.habits.slice(0, 6).map((habit) => {
                  const Icon = HABIT_ICONS[habit.icon] || HABIT_ICONS.target;
                  return (
                    <ListRow
                      key={habit.id}
                      as="li"
                      compact
                      done={habit.completed}
                      control={
                        <button
                          type="button"
                          className={`hv-habit-dot-btn ${habit.completed ? 'is-done' : ''}`}
                          disabled={busyId === habit.id}
                          onClick={() => toggle(habit)}
                          aria-pressed={habit.completed}
                          aria-label={`${habit.completed ? 'Undo' : 'Complete'} ${habit.name}`}
                        >
                          {habit.completed && <Check size={13} aria-hidden />}
                        </button>
                      }
                      title={
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Icon size={14} style={{ color: habit.color || 'var(--text-muted)', flex: 'none' }} aria-hidden />
                          <span>{habit.name}</span>
                        </span>
                      }
                      meta={
                        !habit.completed && (habit.missed_yesterday || habit.missed_last_scheduled) ? (
                          <span className="hv-w-overdue hv-w-meta">Missed</span>
                        ) : !habit.completed && habit.at_risk ? (
                          <span className="hv-w-overdue hv-w-meta">At risk</span>
                        ) : habit.stats.current_streak > 0 ? (
                          <span
                            className="hv-habit-streak"
                            title={`${habit.stats.current_streak} ${habit.frequency === 'weekly' ? 'week' : 'day'} streak`}
                          >
                            <Flame size={12} aria-hidden />
                            {habit.stats.current_streak}
                            {habit.frequency === 'weekly' ? 'w' : 'd'}
                          </span>
                        ) : null
                      }
                    />
                  );
                })}
              </ListRows>
            ) : (
              <EmptyState
                compact
                icon={Flame}
                title="No habits scheduled today"
                text="Start with one small daily routine you want to keep."
                action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setFormOpen(true)}>Add habit</Button>}
              />
            )}
            <div className="hv-w-footer">
              <span className={today.missed_count > 0 ? 'hv-w-overdue hv-w-meta' : 'hv-w-meta'}>
                {today.missed_count > 0
                  ? `${today.missed_count} missed · ${today.completion_percentage}% today`
                  : `${today.completion_percentage}% today`}
              </span>
              <Link to="/habits" className="hv-w-link">
                All habits <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </>
        )}
      </Section>
      <HabitFormModal open={formOpen} onClose={() => setFormOpen(false)} onSave={createHabit} saving={saving} />
    </>
  );
}
