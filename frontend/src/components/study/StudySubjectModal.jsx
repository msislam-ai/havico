import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

const EMPTY_SUBJECT = {
  name: '',
  description: '',
  color: '#6366f1',
  priority: 'medium',
  daily_target_min: '',
  weekly_target_min: '',
};

function subjectValues(subject) {
  if (!subject) return EMPTY_SUBJECT;
  return {
    name: subject.name || '',
    description: subject.description || '',
    color: subject.color || '#6366f1',
    priority: subject.priority || 'medium',
    daily_target_min: subject.daily_target_min ?? '',
    weekly_target_min: subject.weekly_target_min ?? '',
  };
}

export default function StudySubjectModal({ open, onClose, subject, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_SUBJECT);

  useEffect(() => {
    if (open) setForm(subjectValues(subject));
  }, [open, subject]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    onSave({
      name: form.name.trim(),
      description: form.description.trim() || null,
      color: form.color || null,
      priority: form.priority,
      daily_target_min: form.daily_target_min === '' ? null : Number(form.daily_target_min),
      weekly_target_min: form.weekly_target_min === '' ? null : Number(form.weekly_target_min),
    });
  };

  return (
    <Modal
      open={open}
      title={subject ? 'Edit subject' : 'Add subject'}
      onClose={onClose}
      className="hv-study-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-study-subject-${formId}`} loading={saving}>
            {subject ? 'Save changes' : 'Create subject'}
          </Button>
        </>
      }
    >
      <form id={`hv-study-subject-${formId}`} className="hv-study-form" onSubmit={submit}>
        <Field label="Subject name" value={form.name} onChange={(event) => set({ name: event.target.value })} maxLength={120} required autoComplete="off" />
        <Field label="Description" as="textarea" value={form.description} onChange={(event) => set({ description: event.target.value })} maxLength={10000} rows={3} />
        <div className="hv-form-grid">
          <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
          </Field>
          <Field label="Color" type="color" value={form.color} onChange={(event) => set({ color: event.target.value })} />
          <Field label="Daily target (minutes)" type="number" min="1" max="1440" value={form.daily_target_min} onChange={(event) => set({ daily_target_min: event.target.value })} />
          <Field label="Weekly target (minutes)" type="number" min="1" max="10080" value={form.weekly_target_min} onChange={(event) => set({ weekly_target_min: event.target.value })} />
        </div>
      </form>
    </Modal>
  );
}
