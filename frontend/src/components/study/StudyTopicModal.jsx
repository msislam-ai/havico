import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';

const EMPTY_TOPIC = {
  title: '',
  description: '',
  priority: 'medium',
  status: 'not_started',
  progress_percent: 0,
};

function topicValues(topic) {
  if (!topic) return EMPTY_TOPIC;
  return {
    title: topic.title || '',
    description: topic.description || '',
    priority: topic.priority || 'medium',
    status: topic.status || 'not_started',
    progress_percent: Number(topic.progress_percent) || 0,
  };
}

function statusProgress(status) {
  if (status === 'done') return 100;
  if (status === 'in_progress') return 50;
  return 0;
}

function progressStatus(progress) {
  if (progress === 0) return 'not_started';
  if (progress === 100) return 'done';
  return 'in_progress';
}

function countAdvanced(form) {
  let count = 0;
  if (form.description.trim()) count += 1;
  if (form.priority !== 'medium') count += 1;
  if (form.status !== 'not_started') count += 1;
  if (Number(form.progress_percent) > 0) count += 1;
  return count;
}

export default function StudyTopicModal({ open, onClose, topic, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_TOPIC);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setForm(topicValues(topic));
      setError('');
    }
  }, [open, topic]);

  const submit = (event) => {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('Enter a topic name.');
      return;
    }
    onSave({
      title: form.title.trim(),
      description: form.description.trim() || null,
      priority: form.priority,
      status: form.status,
      progress_percent: Number(form.progress_percent),
    });
  };

  const advCount = countAdvanced(form);

  return (
    <Modal
      open={open}
      title={topic ? 'Edit topic' : 'Add topic'}
      onClose={onClose}
      className="hv-study-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-study-topic-${formId}`} loading={saving}>
            {topic ? 'Save changes' : 'Create topic'}
          </Button>
        </>
      }
    >
      <form id={`hv-study-topic-${formId}`} className="hv-study-form" onSubmit={submit} noValidate>
        <Field
          label="Topic name"
          placeholder="e.g. Derivatives, Chapter 3: Cells"
          value={form.title}
          onChange={(event) => {
            setForm((current) => ({ ...current, title: event.target.value }));
            if (error) setError('');
          }}
          maxLength={200}
          required
          autoComplete="off"
          error={error}
        />
        <AdvancedOptions defaultOpen={Boolean(topic && advCount > 0)} summary={advCount > 0 ? `${advCount} set` : 'Description, priority, status, progress'}>
          <Field
            label="Description"
            as="textarea"
            placeholder="Key concepts or resource links"
            value={form.description}
            onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
            maxLength={10000}
            rows={2}
          />
          <div className="hv-form-grid">
            <Field label="Priority" as="select" value={form.priority} onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value }))}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Field>
            <Field
              label="Status"
              as="select"
              value={form.status}
              onChange={(event) => setForm((current) => ({
                ...current,
                status: event.target.value,
                progress_percent: statusProgress(event.target.value),
              }))}
            >
              <option value="not_started">Not started</option>
              <option value="in_progress">In progress</option>
              <option value="done">Completed</option>
            </Field>
          </div>
          <Field
            label={`Progress (${form.progress_percent}%)`}
            type="range"
            min="0"
            max="100"
            step="1"
            value={form.progress_percent}
            onChange={(event) => {
              const progress = Number(event.target.value);
              setForm((current) => ({ ...current, progress_percent: progress, status: progressStatus(progress) }));
            }}
          />
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
