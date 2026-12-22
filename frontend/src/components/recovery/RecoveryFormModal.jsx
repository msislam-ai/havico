import { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Field from '../ui/Field';
import { localDateString } from '../../utils/taskDates';

export default function RecoveryFormModal({ open, onClose, onSave, initial, saving, timeZone }) {
  const [form, setForm] = useState({
    name: '',
    description: '',
    category: '',
    motivation: '',
    target_days: 30,
    start_date: localDateString(timeZone),
  });
  const [error, setError] = useState('');
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  useEffect(() => {
    if (open) {
      setForm({
        name: initial?.name || '',
        description: initial?.description || '',
        category: initial?.category || '',
        motivation: initial?.motivation || '',
        target_days: initial?.target_days || initial?.current_attempt?.target_days || 30,
        start_date: initial?.start_date || localDateString(timeZone),
      });
      setError('');
    }
  }, [open, initial, timeZone]);

  const submit = async (event) => {
    event.preventDefault();
    const targetDays = Number(form.target_days);
    if (!form.name.trim()) {
      setError('Add a name for your challenge.');
      return;
    }
    if (!Number.isInteger(targetDays) || targetDays < 1 || targetDays > 3650) {
      setError('Choose a duration between 1 and 3650 days.');
      return;
    }
    setError('');
    await onSave({
      name: form.name.trim(),
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      motivation: form.motivation.trim() || null,
      target_days: targetDays,
      ...(!initial ? { start_date: form.start_date } : {}),
    });
  };

  return (
    <Modal
      open={open}
      title={initial ? 'Edit your challenge' : 'Create a challenge'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="hv-recovery-form" variant="primary" loading={saving}>
            {initial ? 'Save changes' : 'Create challenge'}
          </Button>
        </>
      }
    >
      <form id="hv-recovery-form" onSubmit={submit} className="hv-recovery-form">
        <Field label="Challenge name" value={form.name} maxLength={160} onChange={(event) => set({ name: event.target.value })} required placeholder="For example, reduce social media" />
        <Field label="Description (optional)" as="textarea" value={form.description} maxLength={5000} onChange={(event) => set({ description: event.target.value })} />
        <div className="hv-form-grid">
          <Field label="Category (optional)" value={form.category} maxLength={60} onChange={(event) => set({ category: event.target.value })} placeholder="Wellbeing, health, focus…" />
          <Field label="Target duration (days)" type="number" min={1} max={3650} value={form.target_days} onChange={(event) => set({ target_days: event.target.value })} />
        </div>
        {!initial && (
          <Field label="Start date" type="date" value={form.start_date} onChange={(event) => set({ start_date: event.target.value })} />
        )}
        <Field label="Personal motivation (optional)" as="textarea" value={form.motivation} maxLength={2000} onChange={(event) => set({ motivation: event.target.value })} hint="This stays private to your account." />
        {error && <p className="hv-field__error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}
