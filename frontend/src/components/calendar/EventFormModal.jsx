import { useEffect, useId, useState } from 'react';
import { Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';
import { weekdayOf } from '../../utils/calendar';
import { formatTime } from '../../utils/dateTime';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EVENT_CATEGORIES = ['birthday', 'meeting', 'university', 'personal', 'deadline', 'appointment', 'other'];
const RECURRENCES = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const REMINDERS = [
  { value: '', label: 'No reminder' },
  { value: '0', label: 'At start time' },
  { value: '5', label: '5 minutes before' },
  { value: '15', label: '15 minutes before' },
  { value: '30', label: '30 minutes before' },
  { value: '60', label: '1 hour before' },
  { value: '1440', label: '1 day before' },
];

export function initialEventValues(date) {
  return {
    title: '',
    description: '',
    category: 'personal',
    location: '',
    color: '#6366f1',
    start_date: date,
    start_time: '09:00',
    end_date: date,
    end_time: '10:00',
    all_day: false,
    recurrence: 'none',
    recurrence_interval: 1,
    recurrence_days: [weekdayOf(date)],
    recurrence_until: '',
    remind_before_min: '',
    scope: 'series',
    occurrence_date: '',
  };
}

function addHour(timeStr) {
  const [h, m] = String(timeStr || '09:00').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '10:00';
  const total = Math.min(23 * 60 + 59, h * 60 + m + 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function eventPayloadFromForm(form, allowConflicts = false) {
  const occurrenceScope = form.scope === 'occurrence';
  return {
    title: form.title.trim(),
    description: (form.description || '').trim() || null,
    category: form.category || 'personal',
    location: (form.location || '').trim() || null,
    color: form.color || '#6366f1',
    start_date: form.start_date,
    start_time: form.start_time || '09:00',
    end_date: form.end_date || form.start_date,
    end_time: form.end_time || '10:00',
    all_day: Boolean(form.all_day),
    recurrence: form.recurrence || 'none',
    recurrence_interval: Number(form.recurrence_interval || 1),
    recurrence_days: form.recurrence === 'weekly' ? form.recurrence_days : [],
    recurrence_until: occurrenceScope ? null : form.recurrence_until || null,
    remind_before_min: form.remind_before_min === '' || form.remind_before_min == null ? null : Number(form.remind_before_min),
    scope: form.scope || 'series',
    occurrence_date: occurrenceScope ? form.occurrence_date : undefined,
    allow_conflicts: allowConflicts,
  };
}

function countAdvanced(form) {
  let count = 0;
  if (form.category && form.category !== 'personal') count += 1;
  if (form.end_date && form.end_date !== form.start_date) count += 1;
  if ((form.location || '').trim()) count += 1;
  if (form.remind_before_min !== '' && form.remind_before_min != null) count += 1;
  if (form.recurrence && form.recurrence !== 'none') count += 1;
  if ((form.description || '').trim()) count += 1;
  if (form.color && form.color !== '#6366f1') count += 1;
  return count;
}

export default function EventFormModal({
  open,
  onClose,
  initialValues,
  editing = false,
  saving = false,
  conflicts = [],
  onClearConflicts,
  onSave,
  onDelete,
  timeZone,
}) {
  const formId = useId();
  const [form, setForm] = useState(() => initialValues || initialEventValues(''));
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setForm(initialValues || initialEventValues(''));
      setError('');
    }
  }, [open, initialValues]);

  if (!open || !form) return null;

  const set = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    if (error) setError('');
  };

  const handleStartDate = (nextDate) => {
    setForm((current) => {
      const keepSameDay = !current.end_date || current.end_date === current.start_date || current.end_date < nextDate;
      return {
        ...current,
        start_date: nextDate,
        end_date: keepSameDay ? nextDate : current.end_date,
        recurrence_days: current.recurrence === 'weekly' && !editing ? [weekdayOf(nextDate)] : current.recurrence_days,
      };
    });
    if (error) setError('');
  };

  const handleStartTime = (nextStart) => {
    setForm((current) => {
      const shouldShiftEnd = !editing && current.start_date === current.end_date && nextStart >= current.end_time;
      return {
        ...current,
        start_time: nextStart,
        end_time: shouldShiftEnd ? addHour(nextStart) : current.end_time,
      };
    });
    if (error) setError('');
  };

  const toggleWeekday = (day) => {
    setForm((current) => {
      const exists = current.recurrence_days.includes(day);
      const next = exists
        ? current.recurrence_days.filter((value) => value !== day)
        : [...current.recurrence_days, day].sort();
      return { ...current, recurrence_days: next };
    });
    if (error) setError('');
  };

  const validateAndSubmit = (event, allowConflicts = false) => {
    if (event) event.preventDefault();
    if (!form.title.trim()) {
      setError('Enter an event title.');
      return;
    }
    if (!form.start_date) {
      setError('Choose a date for this event.');
      return;
    }
    const endDate = form.end_date || form.start_date;
    if (endDate < form.start_date) {
      setError('End date must be on or after the start date.');
      return;
    }
    if (!form.all_day && endDate === form.start_date && form.end_time <= form.start_time) {
      setError('End time must be after start time.');
      return;
    }
    if (form.recurrence === 'weekly' && (!form.recurrence_days || form.recurrence_days.length === 0)) {
      setError('Select at least one weekday for weekly repeat.');
      return;
    }
    setError('');
    onSave(eventPayloadFromForm(form, allowConflicts));
  };

  const advCount = countAdvanced(form);
  const summary = advCount > 0 ? `${advCount} set` : 'Category, location, reminder, repeat';

  return (
    <Modal
      open={open}
      className="hv-calendar-modal"
      title={editing ? 'Edit event' : 'Add event'}
      onClose={() => {
        onClearConflicts?.();
        onClose();
      }}
      actions={
        <>
          {editing && onDelete && (
            <Button variant="danger" icon={Trash2} onClick={onDelete} disabled={saving}>
              Delete
            </Button>
          )}
          <Button
            onClick={() => {
              onClearConflicts?.();
              onClose();
            }}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={`hv-event-form-${formId}`} loading={saving}>
            {editing ? 'Save changes' : 'Create event'}
          </Button>
        </>
      }
    >
      <form id={`hv-event-form-${formId}`} className="hv-calendar-form" onSubmit={validateAndSubmit} noValidate>
        <div className="hv-calendar-form-grid">
          <Field
            className="full"
            label="Title"
            value={form.title}
            placeholder="e.g. Dentist appointment, Team sync"
            maxLength={200}
            required
            autoComplete="off"
            error={error && !form.title.trim() ? error : undefined}
            onChange={(e) => set({ title: e.target.value })}
          />
          <Field
            label="Date"
            type="date"
            value={form.start_date}
            required
            onChange={(e) => handleStartDate(e.target.value)}
          />
          <label className="hv-calendar-checkbox">
            <input
              type="checkbox"
              checked={Boolean(form.all_day)}
              onChange={(e) => set({ all_day: e.target.checked })}
            />
            All-day event
          </label>
          {!form.all_day && (
            <>
              <Field
                label="Start time"
                type="time"
                value={form.start_time}
                required
                onChange={(e) => handleStartTime(e.target.value)}
              />
              <Field
                label="End time"
                type="time"
                value={form.end_time}
                required
                onChange={(e) => set({ end_time: e.target.value })}
              />
            </>
          )}
        </div>

        {editing && form.recurrence !== 'none' && (
          <Field
            label="Apply changes to"
            as="select"
            value={form.scope}
            onChange={(e) => {
              const scope = e.target.value;
              setForm((current) => ({
                ...current,
                ...(scope === 'series' ? current.seriesValues : current.occurrenceValues),
                scope,
              }));
            }}
          >
            <option value="occurrence">This occurrence only</option>
            <option value="series">Entire series</option>
          </Field>
        )}

        <AdvancedOptions defaultOpen={editing && advCount > 0} summary={summary}>
          <div className="hv-calendar-form-grid">
            <Field
              label="Category"
              as="select"
              value={form.category}
              onChange={(e) => set({ category: e.target.value })}
            >
              {EVENT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category[0].toUpperCase() + category.slice(1)}
                </option>
              ))}
            </Field>
            <Field
              label="End date"
              type="date"
              value={form.end_date}
              onChange={(e) => set({ end_date: e.target.value })}
            />
            <Field
              label="Location"
              value={form.location || ''}
              placeholder="e.g. Room 204 or Zoom link"
              maxLength={255}
              onChange={(e) => set({ location: e.target.value })}
            />
            <Field
              label="Reminder"
              as="select"
              value={form.remind_before_min ?? ''}
              onChange={(e) => set({ remind_before_min: e.target.value })}
            >
              {REMINDERS.map((reminder) => (
                <option key={reminder.value} value={reminder.value}>
                  {reminder.label}
                </option>
              ))}
            </Field>
            <Field
              label="Repeat"
              as="select"
              value={form.recurrence}
              disabled={editing && form.scope === 'occurrence'}
              onChange={(e) => set({ recurrence: e.target.value })}
            >
              {RECURRENCES.map((recurrence) => (
                <option key={recurrence} value={recurrence}>
                  {recurrence === 'none' ? 'Does not repeat' : `Every ${recurrence}`}
                </option>
              ))}
            </Field>
            <Field
              label="Color"
              type="color"
              value={form.color || '#6366f1'}
              onChange={(e) => set({ color: e.target.value })}
            />
            {form.recurrence !== 'none' && (
              <>
                <Field
                  label="Repeat every"
                  type="number"
                  min="1"
                  max="366"
                  value={form.recurrence_interval}
                  disabled={editing && form.scope === 'occurrence'}
                  onChange={(e) => set({ recurrence_interval: e.target.value })}
                />
                <Field
                  label="Repeat until"
                  type="date"
                  value={form.recurrence_until || ''}
                  disabled={editing && form.scope === 'occurrence'}
                  onChange={(e) => set({ recurrence_until: e.target.value })}
                />
                {form.recurrence === 'weekly' && (
                  <div className="hv-calendar-weekdays full" role="group" aria-label="Repeat on weekdays">
                    {WEEKDAY_SHORT.map((day, index) => (
                      <label key={day}>
                        <input
                          type="checkbox"
                          checked={form.recurrence_days.includes(index)}
                          disabled={editing && form.scope === 'occurrence'}
                          onChange={() => toggleWeekday(index)}
                        />
                        {day}
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
            <Field
              label="Description"
              as="textarea"
              className="full"
              placeholder="Optional notes or agenda"
              rows={2}
              value={form.description || ''}
              maxLength={10000}
              onChange={(e) => set({ description: e.target.value })}
            />
          </div>
        </AdvancedOptions>

        {error && form.title.trim() && (
          <p className="hv-form-error" role="alert">{error}</p>
        )}

        {conflicts.length > 0 && (
          <div className="hv-calendar-conflicts" role="alert">
            <strong>This overlaps another scheduled item.</strong>
            <ul>
              {conflicts.slice(0, 4).map((item) => (
                <li key={`${item.occurrence_id}:${item.with_id}`}>
                  {item.title} · {formatTime(item.starts_at, { timeZone })}
                </li>
              ))}
            </ul>
            <div>
              <Button size="sm" type="button" onClick={() => onClearConflicts?.()}>
                Change event
              </Button>
              <Button
                size="sm"
                variant="primary"
                type="button"
                loading={saving}
                onClick={() => validateAndSubmit(null, true)}
              >
                Save anyway
              </Button>
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}
