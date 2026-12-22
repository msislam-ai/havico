import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, Flame, Plus } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import HabitFormModal from './HabitFormModal';
import { HABIT_ICONS } from '../../utils/habitOptions';

export default function HabitsWidget() {
  const toast = useToast();
  const [today, setToday] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setToday(await api.get('/habits/today'));
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (habit) => {
    setBusyId(habit.id);
    try {
      if (habit.completed) await api.delete(`/habits/${habit.id}/check-ins/${today.date}`);
      else await api.post(`/habits/${habit.id}/check-ins`, { date: today.date });
      await load();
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
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card className="hv-widget hv-habit-widget">
        <CardHeader>
          <h3 className="hv-widget__title"><Flame size={17} aria-hidden /> Today's habits</h3>
          <Button size="sm" icon={Plus} onClick={() => setFormOpen(true)}>Add</Button>
        </CardHeader>
        <CardBody>
          {error ? (
            <EmptyState icon={AlertTriangle} title="Couldn't load habits" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} />
          ) : !today ? (
            <div aria-busy="true"><Skeleton height={18} /><Skeleton height={12} style={{ marginTop: 12 }} /></div>
          ) : (
            <>
              <div className="hv-habit-widget__progress">
                <strong>{today.completed}<span> / {today.total}</span></strong>
                <span>completed today</span>
                <div className="hv-task-progress" role="progressbar" aria-label="Today's habit completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={today.completion_percentage}>
                  <span style={{ width: `${today.completion_percentage}%` }} />
                </div>
              </div>
              {today.habits.length ? (
                <ul className="hv-habit-widget__list">
                  {today.habits.slice(0, 5).map((habit) => {
                    const Icon = HABIT_ICONS[habit.icon] || HABIT_ICONS.target;
                    return (
                      <li key={habit.id}>
                        <span className="hv-habit-widget__name">
                          <Icon size={16} style={{ color: habit.color || undefined }} aria-hidden />
                          <span className={habit.completed ? 'is-completed' : ''}>{habit.name}</span>
                          {habit.stats.current_streak > 0 && (
                            <small title={`${habit.stats.current_streak} ${habit.frequency === 'weekly' ? 'week' : 'day'} streak`}>
                              <Flame size={12} aria-hidden />{habit.stats.current_streak}{habit.frequency === 'weekly' ? 'w' : 'd'}
                            </small>
                          )}
                        </span>
                        <Button
                          size="sm"
                          variant={habit.completed ? 'primary' : 'secondary'}
                          icon={Check}
                          iconOnly
                          disabled={busyId === habit.id}
                          onClick={() => toggle(habit)}
                          aria-label={`${habit.completed ? 'Undo' : 'Complete'} ${habit.name}`}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="hv-muted hv-habit-widget__empty">No habits scheduled for today. Add your first habit.</p>
              )}
              <div className="hv-habit-widget__footer">
                <span className="hv-muted">{today.completion_percentage}% consistency today</span>
                <Link to="/habits">View all habits <ArrowRight size={14} aria-hidden /></Link>
              </div>
            </>
          )}
        </CardBody>
      </Card>
      <HabitFormModal open={formOpen} onClose={() => setFormOpen(false)} onSave={createHabit} saving={saving} />
    </>
  );
}
