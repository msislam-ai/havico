import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';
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

function countAdvanced(form) {
  let count = 0;
  if (form.description.trim()) count += 1;
  if (form.category.trim()) count += 1;
  if (form.color && form.color !== EMPTY_HABIT.color) count += 1;
  if (form.icon && form.icon !== EMPTY_HABIT.icon) count += 1;
  return count;
}

export default function HabitFormModal({ open, onClose, habit, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_HABIT);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) {
      setForm(formValues(habit));
      setErrors({});
    }
  }, [open, habit]);

  const set = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    const keys = Object.keys(patch);
    if (keys.some((k) => errors[k])) {
      setErrors((current) => {
        const next = { ...current };
        keys.forEach((k) => delete next[k]);
        return next;
      });
    }
  };

  const toggleDay = (day) => {
    const days = new Set(form.target_days);
    if (days.has(day)) days.delete(day);
    else days.add(day);
    set({ target_days: [...days].sort((a, b) => a - b) });
  };

  const submit = (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!form.name.trim()) nextErrors.name = 'Enter a habit name.';
    if (form.frequency === 'days' && form.target_days.length === 0) {
      nextErrors.target_days = 'Choose at least one day.';
    }
    if (form.frequency === 'weekly') {
      const target = Number(form.weekly_target);
      if (!Number.isInteger(target) || target < 1 || target > 7) {
        nextErrors.weekly_target = 'Enter a number from 1 to 7.';
      }
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    onSave({
      ...form,
      name: form.name.trim(),
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      target_days: form.frequency === 'days' ? form.target_days : [],
      weekly_target: form.frequency === 'weekly' ? Number(form.weekly_target) : null,
    });
  };

  const customCategory = form.category && !CATEGORIES.includes(form.category);
  const advCount = countAdvanced(form);
  const advSummary = advCount > 0 ? `${advCount} set` : 'Description, category, color, icon';

  return (
    <Modal
      open={open}
      title={habit ? 'Edit habit' : 'Create a habit'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`havico-habit-form-${formId}`} loading={saving}>
            {habit ? 'Save changes' : 'Create habit'}
          </Button>
        </>
      }
    >
      <form id={`havico-habit-form-${formId}`} className="hv-habit-form" onSubmit={submit} noValidate>
        <Field
          label="Habit name"
          placeholder="e.g. Read 20 pages, Drink water"
          value={form.name}
          onChange={(event) => set({ name: event.target.value })}
          maxLength={160}
          required
          autoComplete="off"
          error={errors.name}
        />
        <div className="hv-form-grid">
          <Field label="Frequency" as="select" value={form.frequency} onChange={(event) => set({ frequency: event.target.value })}>
            <option value="daily">Every day</option>
            <option value="days">Selected days</option>
            <option value="weekly">Weekly goal</option>
          </Field>
          {form.frequency === 'weekly' && (
            <Field
              label="Times per week"
              type="number"
              min={1}
              max={7}
              value={form.weekly_target}
              onChange={(event) => set({ weekly_target: event.target.value })}
              error={errors.weekly_target}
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
            {(errors.target_days || form.target_days.length === 0) && (
              <span className={errors.target_days ? 'hv-field__error' : 'hv-field__hint'}>
                {errors.target_days || 'Choose at least one day.'}
              </span>
            )}
          </fieldset>
        )}
        <AdvancedOptions defaultOpen={Boolean(habit && advCount > 0)} summary={advSummary}>
          <Field
            label="Category"
            as="select"
            value={form.category}
            onChange={(event) => set({ category: event.target.value })}
          >
            <option value="">No category</option>
            {customCategory && <option value={form.category}>{form.category}</option>}
            {CATEGORIES.map((category) => <option value={category} key={category}>{category}</option>)}
          </Field>
          <Field
            label="Description"
            as="textarea"
            placeholder="Why this habit matters or how you'll track it"
            value={form.description}
            onChange={(event) => set({ description: event.target.value })}
            maxLength={5000}
            rows={2}
          />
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
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
