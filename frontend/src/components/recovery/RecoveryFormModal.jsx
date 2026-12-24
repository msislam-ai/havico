import { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Field from '../ui/Field';
import AdvancedOptions from '../ui/AdvancedOptions';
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
  const set = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    if (error) setError('');
  };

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

  const advCount = (
    (form.description.trim() ? 1 : 0)
    + (form.category.trim() ? 1 : 0)
    + (form.motivation.trim() ? 1 : 0)
    + (!initial && form.start_date !== localDateString(timeZone) ? 1 : 0)
  );

  return (
    <Modal
      open={open}
      title={initial ? 'Edit your challenge' : 'Create a challenge'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="hv-recovery-form" variant="primary" loading={saving}>
            {initial ? 'Save changes' : 'Create challenge'}
          </Button>
        </>
      }
    >
      <form id="hv-recovery-form" onSubmit={submit} className="hv-recovery-form" noValidate>
        <Field
          label="Challenge name"
          value={form.name}
          maxLength={160}
          onChange={(event) => set({ name: event.target.value })}
          required
          placeholder="e.g. Reduce social media"
          error={error && !form.name.trim() ? error : undefined}
        />
        <Field
          label="Target duration (days)"
          type="number"
          min={1}
          max={3650}
          value={form.target_days}
          onChange={(event) => set({ target_days: event.target.value })}
          hint="Defaults to 30 days."
          error={error && form.name.trim() ? error : undefined}
        />
        <AdvancedOptions defaultOpen={Boolean(initial && advCount > 0)} summary={advCount > 0 ? `${advCount} set` : 'Description, category, motivation, start date'}>
          <Field label="Category" value={form.category} maxLength={60} onChange={(event) => set({ category: event.target.value })} placeholder="Wellbeing, health, focus…" />
          {!initial && (
            <Field label="Start date" type="date" value={form.start_date} onChange={(event) => set({ start_date: event.target.value })} />
          )}
          <Field label="Description" as="textarea" rows={2} placeholder="What rules or boundaries you want to keep" value={form.description} maxLength={5000} onChange={(event) => set({ description: event.target.value })} />
          <Field label="Personal motivation" as="textarea" rows={2} placeholder="Why this matters to you" value={form.motivation} maxLength={2000} onChange={(event) => set({ motivation: event.target.value })} hint="This stays private to your account." />
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
