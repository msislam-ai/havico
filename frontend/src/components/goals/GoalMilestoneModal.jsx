import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

export default function GoalMilestoneModal({ open, onClose, milestone, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState({ title: '', target_value: '', due_date: '' });
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setForm({
        title: milestone?.title || '',
        target_value: milestone?.target_value || '',
        due_date: milestone?.due_date || '',
      });
    }
  }, [open, milestone]);

  return (
    <Modal
      open={open}
      title={milestone ? 'Edit milestone' : 'Add a milestone'}
      onClose={onClose}
      className="hv-goal-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-goal-milestone-${formId}`} loading={saving}>
            {milestone ? 'Save changes' : 'Add milestone'}
          </Button>
        </>
      }
    >
      <form
        id={`hv-goal-milestone-${formId}`}
        className="hv-goal-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!form.title.trim()) {
            setError('Enter a milestone title.');
            return;
          }
          onSave({
            title: form.title.trim(),
            target_value: form.target_value || null,
            due_date: form.due_date || null,
          });
        }}
      >
        <Field
          label="Milestone title"
          placeholder="e.g. Finish week 1 plan"
          value={form.title}
          onChange={(event) => {
            setForm((current) => ({ ...current, title: event.target.value }));
            if (error) setError('');
          }}
          error={error}
          maxLength={200}
          required
        />
        <div className="hv-form-grid">
          <Field label="Target value (optional)" placeholder="e.g. 5" type="number" min="0.01" step="0.01" value={form.target_value} onChange={(event) => setForm((current) => ({ ...current, target_value: event.target.value }))} />
          <Field label="Deadline (optional)" type="date" value={form.due_date} onChange={(event) => setForm((current) => ({ ...current, due_date: event.target.value }))} />
        </div>
      </form>
    </Modal>
  );
}
