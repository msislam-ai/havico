import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import { HABIT_COLORS, HABIT_ICONS, WEEKDAYS } from '../../utils/habitOptions';

const CATEGORIES = ['Health', 'Fitness', 'Learning', 'Productivity', 'Wellness', 'Personal growth', 'Other'];
const EMPTY_HABIT = {
  name: '',
  description: '',
  category: '',
  color: HABIT_COLORS[6],
  icon: 'target',
  frequency: 'daily',
  target_days: [],
  weekly_target: 3,
};

function formValues(habit) {
  if (!habit) return EMPTY_HABIT;
  return {
    name: habit.name || '',
    description: habit.description || '',
    category: habit.category || '',
    color: habit.color || HABIT_COLORS[6],
    icon: habit.icon || 'target',
    frequency: habit.frequency || 'daily',
    target_days: habit.target_days || [],
    weekly_target: habit.weekly_target || 3,
  };
}

export default function HabitFormModal({ open, onClose, habit, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_HABIT);

  useEffect(() => {
    if (open) setForm(formValues(habit));
  }, [open, habit]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const toggleDay = (day) => {
    const days = new Set(form.target_days);
    if (days.has(day)) days.delete(day);
    else days.add(day);
    set({ target_days: [...days].sort((a, b) => a - b) });
  };
  const submit = (event) => {
    event.preventDefault();
    onSave({
      ...form,
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      target_days: form.frequency === 'days' ? form.target_days : [],
      weekly_target: form.frequency === 'weekly' ? Number(form.weekly_target) : null,
    });
  };
  const invalidDays = form.frequency === 'days' && form.target_days.length === 0;
  const customCategory = form.category && !CATEGORIES.includes(form.category);

  return (
    <Modal
      open={open}
      title={habit ? 'Edit habit' : 'Create a habit'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`havico-habit-form-${formId}`} loading={saving} disabled={invalidDays}>
            {habit ? 'Save changes' : 'Create habit'}
          </Button>
        </>
      }
    >
      <form id={`havico-habit-form-${formId}`} className="hv-habit-form" onSubmit={submit}>
        <Field
          label="Habit name"
          value={form.name}
          onChange={(event) => set({ name: event.target.value })}
          maxLength={160}
          required
          autoComplete="off"
        />
        <Field
          label="Description"
          as="textarea"
          value={form.description}
          onChange={(event) => set({ description: event.target.value })}
          maxLength={5000}
          rows={3}
        />
        <div className="hv-form-grid">
          <Field label="Category (optional)" as="select" value={form.category} onChange={(event) => set({ category: event.target.value })}>
            <option value="">Choose a category</option>
            {customCategory && <option value={form.category}>{form.category}</option>}
            {CATEGORIES.map((category) => <option value={category} key={category}>{category}</option>)}
          </Field>
          <Field label="Frequency" as="select" value={form.frequency} onChange={(event) => set({ frequency: event.target.value })}>
            <option value="daily">Every day</option>
            <option value="days">Selected days</option>
            <option value="weekly">Weekly goal</option>
          </Field>
          {form.frequency === 'weekly' && (
            <Field
              label="Completions per week"
              type="number"
              min={1}
              max={7}
              value={form.weekly_target}
              onChange={(event) => set({ weekly_target: event.target.value })}
              required
            />
          )}
        </div>
        {form.frequency === 'days' && (
          <fieldset className="hv-habit-days">
            <legend>Target days</legend>
            <div className="hv-habit-days__choices">
              {WEEKDAYS.map(({ value, label, full }) => (
                <button
                  key={value}
                  type="button"
                  className="hv-habit-day"
                  aria-pressed={form.target_days.includes(value)}
                  aria-label={full}
                  onClick={() => toggleDay(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {form.target_days.length === 0 && <span className="hv-field__hint">Choose at least one day.</span>}
          </fieldset>
        )}
        <fieldset className="hv-habit-appearance">
          <legend>Color</legend>
          <div className="hv-habit-colors">
            {HABIT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="hv-habit-color"
                style={{ '--habit-color': color }}
                aria-label={`Choose ${color} color`}
                aria-pressed={form.color === color}
                onClick={() => set({ color })}
              />
            ))}
          </div>
        </fieldset>
        <fieldset className="hv-habit-appearance">
          <legend>Icon</legend>
          <div className="hv-habit-icons">
            {Object.entries(HABIT_ICONS).map(([name, Icon]) => (
              <button
                key={name}
                type="button"
                className="hv-habit-icon-choice"
                aria-label={`Choose ${name.replace('-', ' ')} icon`}
                aria-pressed={form.icon === name}
                onClick={() => set({ icon: name })}
              >
                <Icon size={18} aria-hidden />
              </button>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
