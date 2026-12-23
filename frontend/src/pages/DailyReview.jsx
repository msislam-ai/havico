import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { localToday, shiftCalendarDate } from '../utils/calendar';
import { formatDate } from '../utils/dateTime';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Section from '../components/ui/Section';
import HintBanner from '../components/ui/HintBanner';
import Skeleton from '../components/ui/Skeleton';
import './DailyReview.css';

const emptyReview = {
  mood: '',
  energy: '',
  reflection: '',
  tomorrow_priorities: [],
};

export default function DailyReview() {
  const { profile } = useAuth();
  const toast = useToast();
  const today = localToday(profile.user.timezone);
  const [date, setDate] = useState(today);
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyReview);

  const load = useCallback(async () => {
    setError('');
    try {
      const [day, past] = await Promise.all([
        api.get(`/daily-reviews?date=${encodeURIComponent(date)}`),
        api.get('/daily-reviews/history?limit=30'),
      ]);
      setData(day);
      setForm(day.review || emptyReview);
      setHistory(past.reviews);
    } catch (err) {
      setError(err.message);
    }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await api.put(`/daily-reviews/${date}`, {
        mood: form.mood === '' || form.mood == null ? null : Number(form.mood),
        energy: form.energy === '' || form.energy == null ? null : Number(form.energy),
        reflection: form.reflection.trim() || null,
        tomorrow_priorities: form.tomorrow_priorities
          .map((priority) => priority.trim())
          .filter(Boolean)
          .slice(0, 10),
      });
      setData(response);
      setForm(response.review || emptyReview);
      const past = await api.get('/daily-reviews/history?limit=30');
      setHistory(past.reviews);
      toast.success('Daily review saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const moveDate = (days) => setDate((current) => shiftCalendarDate(current, days));

  if (error && !data) {
    return (
      <EmptyState
        title="Couldn't load your daily review"
        text={error}
        action={<Button variant="primary" onClick={load}>Try again</Button>}
      />
    );
  }

  return (
    <div className="hv-daily-review">
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Daily review</h1>
          <p>Reflect on what happened and choose what matters tomorrow.</p>
        </div>
      </div>

      <HintBanner
        id="daily-review-intro"
        title="Your day, summarized automatically"
        text="Completed and open tasks for the chosen date pull in below so you can reflect quickly and set priorities for tomorrow."
      />

      <div className="hv-daily-review__date">
        <Button variant="ghost" iconOnly aria-label="Previous day" onClick={() => moveDate(-1)}>
          <ChevronLeft size={18} aria-hidden />
        </Button>
        <Field
          label="Review date"
          type="date"
          value={date}
          max={today}
          onChange={(event) => setDate(event.target.value || today)}
        />
        <Button variant="ghost" iconOnly aria-label="Next day" disabled={date >= today} onClick={() => moveDate(1)}>
          <ChevronRight size={18} aria-hidden />
        </Button>
        {date !== today && <Button variant="secondary" size="sm" onClick={() => setDate(today)}>Today</Button>}
      </div>

      {error && <div className="hv-alert" role="alert">{error}</div>}

      {!data ? (
        <Skeleton height={360} />
      ) : (
        <div className="hv-daily-review__grid">
          <div className="hv-daily-review__main">
            <Section
              title="Today at a glance"
              subtitle={formatDate(date, { timeZone: profile.user.timezone })}
              ruled
            >
              <div className="hv-daily-review__task-columns">
                <TaskList title="Completed" tasks={data.tasks.completed} completed />
                <TaskList title="Still open" tasks={data.tasks.incomplete} />
              </div>
            </Section>

            <Section title="Your reflection" ruled>
              <form onSubmit={save} className="hv-daily-review__form">
                <div className="hv-daily-review__ratings">
                  <Field
                    label="Mood (optional)"
                    as="select"
                    value={form.mood ?? ''}
                    onChange={(event) => set({ mood: event.target.value })}
                  >
                    <option value="">Not recorded</option>
                    {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} / 5</option>)}
                  </Field>
                  <Field
                    label="Energy (optional)"
                    as="select"
                    value={form.energy ?? ''}
                    onChange={(event) => set({ energy: event.target.value })}
                  >
                    <option value="">Not recorded</option>
                    {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} / 5</option>)}
                  </Field>
                </div>
                <Field
                  label="Reflection"
                  as="textarea"
                  rows={5}
                  maxLength={10000}
                  placeholder="What went well? What would you like to improve?"
                  value={form.reflection || ''}
                  onChange={(event) => set({ reflection: event.target.value })}
                />
                <Field
                  label="Tomorrow's priorities (one per line)"
                  as="textarea"
                  rows={3}
                  maxLength={2600}
                  placeholder={'Finish the project proposal\nGo for a walk'}
                  value={(form.tomorrow_priorities || []).join('\n')}
                  onChange={(event) => set({ tomorrow_priorities: event.target.value.split('\n').slice(0, 10) })}
                />
                <div className="hv-daily-review__save">
                  <Button type="submit" variant="primary" loading={saving}>Save review</Button>
                  {data.review?.updated_at && <span className="hv-muted">Saved</span>}
                </div>
              </form>
            </Section>
          </div>

          <Section
            title="Past reviews"
            ruled
            actions={(
              <Button variant="ghost" size="sm" iconOnly aria-label="Refresh history" onClick={load}>
                <RefreshCw size={15} aria-hidden />
              </Button>
            )}
          >
            {history.length ? (
              <ul className="hv-daily-review__history">
                {history.map((item) => (
                  <li key={item.review_date}>
                    <button
                      type="button"
                      className={date === item.review_date ? 'active' : ''}
                      onClick={() => setDate(item.review_date)}
                    >
                      <span>{formatDate(item.review_date, { timeZone: profile.user.timezone })}</span>
                      <span className="hv-daily-review__history-excerpt">
                        {item.reflection ? item.reflection.slice(0, 70) : 'Review saved'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hv-muted">Your saved reviews will appear here.</p>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

function TaskList({ title, tasks, completed = false }) {
  return (
    <div>
      <h3>{title} <span className="hv-muted">({tasks.length})</span></h3>
      {tasks.length ? (
        <ul className="hv-daily-review__tasks">
          {tasks.map((task) => (
            <li key={task.id}>
              {completed
                ? <CheckCircle2 size={16} aria-hidden />
                : <span className={`hv-priority hv-priority--${task.priority}`} aria-hidden />}
              <span>{task.title}</span>
              {!completed && <span className="hv-muted">{task.priority}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="hv-muted">{completed ? 'No tasks completed on this date.' : 'No unfinished tasks due this date.'}</p>
      )}
    </div>
  );
}
