import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';

const EMPTY_GOAL = {
  title: '',
  description: '',
  category: '',
  goal_type: 'short_term',
  priority: 'medium',
  progress_method: 'milestones',
  start_date: '',
  deadline: '',
  target_value: '',
  unit: '',
  status: 'active',
};

function goalValues(goal) {
  if (!goal) return EMPTY_GOAL;
  return {
    title: goal.title || '',
    description: goal.description || '',
    category: goal.category || '',
    goal_type: goal.goal_type || 'short_term',
    priority: goal.priority || 'medium',
    progress_method: goal.progress_method || 'manual',
    start_date: goal.start_date || '',
    deadline: goal.deadline || '',
    target_value: goal.target_value || '',
    unit: goal.unit || '',
    status: goal.status === 'paused' ? 'paused' : 'active',
  };
}

function countAdvanced(form, goal) {
  let count = 0;
  if (form.description.trim()) count += 1;
  if (form.category.trim()) count += 1;
  if (form.goal_type !== 'short_term') count += 1;
  if (form.priority !== 'medium') count += 1;
  if (form.progress_method === 'manual') count += 1;
  if (form.start_date) count += 1;
  if (!goal && form.status !== 'active') count += 1;
  return count;
}

export default function GoalFormModal({ open, onClose, goal, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_GOAL);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) {
      setForm(goalValues(goal));
      setErrors({});
    }
  }, [open, goal]);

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

  const submit = (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!form.title.trim()) nextErrors.title = 'Enter a goal title.';
    if (form.start_date && form.deadline && form.start_date > form.deadline) {
      nextErrors.deadline = 'Target date must be on or after the start date.';
    }
    if (form.progress_method === 'manual' && (!form.target_value || Number(form.target_value) <= 0)) {
      nextErrors.target_value = 'Enter a target greater than 0.';
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    const data = {
      title: form.title.trim(),
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      goal_type: form.goal_type,
      priority: form.priority,
      progress_method: form.progress_method,
      start_date: form.start_date || null,
      deadline: form.deadline || null,
      target_value: form.progress_method === 'manual' ? String(form.target_value) : null,
      unit: form.progress_method === 'manual' ? form.unit.trim() || null : null,
    };
    if (!goal) {
      data.current_value = '0';
      data.status = form.status;
    }
    onSave(data);
  };

  const advCount = countAdvanced(form, goal);
  const advSummary = advCount > 0 ? `${advCount} set` : 'Tracking, priority, type, notes';

  return (
    <Modal
      open={open}
      title={goal ? 'Edit goal' : 'Create a goal'}
      onClose={onClose}
      className="hv-goal-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-goal-form-${formId}`} loading={saving}>
            {goal ? 'Save changes' : 'Create goal'}
          </Button>
        </>
      }
    >
      <form id={`hv-goal-form-${formId}`} className="hv-goal-form" onSubmit={submit} noValidate>
        <Field
          label="Goal title"
          placeholder="e.g. Run a 5K, Read 12 books"
          value={form.title}
          onChange={(event) => set({ title: event.target.value })}
          maxLength={200}
          required
          autoComplete="off"
          error={errors.title}
        />
        <Field
          label="Target date"
          type="date"
          value={form.deadline}
          onChange={(event) => set({ deadline: event.target.value })}
          hint="Optional. Defaults to tracking progress with milestones."
          error={errors.deadline}
        />
        <AdvancedOptions defaultOpen={Boolean((goal && advCount > 0) || errors.target_value)} summary={advSummary}>
          <Field
            label="Description"
            as="textarea"
            placeholder="What does success look like?"
            value={form.description}
            onChange={(event) => set({ description: event.target.value })}
            maxLength={10000}
            rows={2}
          />
          <div className="hv-form-grid">
            <Field
              label="Category"
              placeholder="e.g. Fitness, Career"
              value={form.category}
              onChange={(event) => set({ category: event.target.value })}
              maxLength={60}
            />
            <Field label="Goal type" as="select" value={form.goal_type} onChange={(event) => set({ goal_type: event.target.value })}>
              <option value="short_term">Short-term</option>
              <option value="long_term">Long-term</option>
            </Field>
            <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Field>
            <Field label="Progress method" as="select" value={form.progress_method} onChange={(event) => set({ progress_method: event.target.value })}>
              <option value="milestones">Milestone completion</option>
              <option value="manual">Manual target</option>
            </Field>
            {form.progress_method === 'manual' ? (
              <>
                <Field
                  label="Progress target"
                  type="number"
                  placeholder="e.g. 12"
                  min="0.01"
                  step="0.01"
                  value={form.target_value}
                  onChange={(event) => set({ target_value: event.target.value })}
                  error={errors.target_value}
                  required
                />
                <Field
                  label="Unit"
                  value={form.unit}
                  onChange={(event) => set({ unit: event.target.value })}
                  maxLength={30}
                  placeholder="e.g. books, hours, km"
                />
              </>
            ) : (
              <p className="hv-goal-method-hint full">Progress will be calculated automatically as you complete milestones.</p>
            )}
            <Field label="Start date" type="date" value={form.start_date} onChange={(event) => set({ start_date: event.target.value })} />
            {!goal && (
              <Field label="Initial status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
              </Field>
            )}
          </div>
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
