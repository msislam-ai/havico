import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

export default function ProjectMilestoneModal({ open, onClose, milestone, onSave, saving = false }) {
  const formId = useId();
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setTitle(milestone?.title || '');
      setDueDate(milestone?.due_date || '');
    }
  }, [open, milestone]);

  return (
    <Modal
      open={open}
      title={milestone ? 'Edit milestone' : 'Add a milestone'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-project-milestone-${formId}`} loading={saving}>
            {milestone ? 'Save changes' : 'Add milestone'}
          </Button>
        </>
      }
    >
      <form
        id={`hv-project-milestone-${formId}`}
        className="hv-project-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) {
            setError('Enter a milestone title.');
            return;
          }
          onSave({ title: title.trim(), due_date: dueDate || null });
        }}
      >
        <Field
          label="Milestone title"
          placeholder="e.g. Launch beta version"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            if (error) setError('');
          }}
          error={error}
          maxLength={200}
          required
        />
        <Field label="Deadline (optional)" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
      </form>
    </Modal>
  );
}
