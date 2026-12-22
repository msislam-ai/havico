import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

const EMPTY_GOAL = {
  title: '',
  description: '',
  category: '',
  goal_type: 'short_term',
  priority: 'medium',
  progress_method: 'manual',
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

export default function GoalFormModal({ open, onClose, goal, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_GOAL);

  useEffect(() => {
    if (open) setForm(goalValues(goal));
  }, [open, goal]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    const data = {
      title: form.title.trim(),
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      goal_type: form.goal_type,
      priority: form.priority,
      progress_method: form.progress_method,
      start_date: form.start_date || null,
      deadline: form.deadline || null,
      target_value: form.progress_method === 'manual' ? form.target_value || null : null,
      unit: form.progress_method === 'manual' ? form.unit.trim() || null : null,
    };
    if (!goal) {
      data.current_value = '0';
      data.status = form.status;
    }
    onSave(data);
  };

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
      <form id={`hv-goal-form-${formId}`} className="hv-goal-form" onSubmit={submit}>
        <Field label="Goal title" value={form.title} onChange={(event) => set({ title: event.target.value })} maxLength={200} required autoComplete="off" />
        <Field label="Description" as="textarea" value={form.description} onChange={(event) => set({ description: event.target.value })} maxLength={10000} rows={3} />
        <div className="hv-form-grid">
          <Field label="Category (optional)" value={form.category} onChange={(event) => set({ category: event.target.value })} maxLength={60} />
          <Field label="Goal type" as="select" value={form.goal_type} onChange={(event) => set({ goal_type: event.target.value })}>
            <option value="short_term">Short-term</option><option value="long_term">Long-term</option>
          </Field>
          <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
          </Field>
          <Field label="Progress method" as="select" value={form.progress_method} onChange={(event) => set({ progress_method: event.target.value })}>
            <option value="manual">Manual progress</option><option value="milestones">Milestone completion</option>
          </Field>
          <Field label="Start date (optional)" type="date" value={form.start_date} onChange={(event) => set({ start_date: event.target.value })} />
          <Field label="Target date (optional)" type="date" value={form.deadline} onChange={(event) => set({ deadline: event.target.value })} />
          {form.progress_method === 'manual' ? (
            <>
              <Field label="Progress target" type="number" min="0.01" step="0.01" value={form.target_value} onChange={(event) => set({ target_value: event.target.value })} required />
              <Field label="Unit (optional)" value={form.unit} onChange={(event) => set({ unit: event.target.value })} maxLength={30} placeholder="books, hours, steps..." />
            </>
          ) : (
            <p className="hv-goal-method-hint">Progress will be calculated from completed milestones.</p>
          )}
          {!goal && (
            <Field label="Initial status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
              <option value="active">Active</option><option value="paused">Paused</option>
            </Field>
          )}
        </div>
      </form>
    </Modal>
  );
}
