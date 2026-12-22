import { useEffect, useId, useState } from 'react';
import { api } from '../../services/api';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

export default function StudyStartModal({ open, onClose, subjects, initialSubjectId, onStart, starting = false }) {
  const formId = useId();
  const [form, setForm] = useState({ subject_id: '', topic_id: '', duration_minutes: 25, notes: '' });
  const [topics, setTopics] = useState([]);
  const [topicError, setTopicError] = useState(null);
  const [loadingTopics, setLoadingTopics] = useState(false);

  useEffect(() => {
    if (open) {
      setForm({
        subject_id: String(initialSubjectId || subjects[0]?.id || ''),
        topic_id: '',
        duration_minutes: 25,
        notes: '',
      });
    }
  }, [open, initialSubjectId, subjects]);

  useEffect(() => {
    let active = true;
    if (!open || !form.subject_id) {
      setTopics([]);
      return () => { active = false; };
    }
    setLoadingTopics(true);
    setTopicError(null);
    api.get(`/study/subjects/${form.subject_id}/topics`)
      .then(({ topics: result }) => { if (active) setTopics(result); })
      .catch((error) => { if (active) setTopicError(error.message); })
      .finally(() => { if (active) setLoadingTopics(false); });
    return () => { active = false; };
  }, [open, form.subject_id]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    const subject = subjects.find((item) => item.id === Number(form.subject_id));
    onStart({
      subject_id: Number(form.subject_id),
      topic_id: form.topic_id ? Number(form.topic_id) : null,
      duration_minutes: Number(form.duration_minutes),
      title: subject?.name || 'Study session',
      study_notes: form.notes.trim() || null,
    });
  };

  return (
    <Modal
      open={open}
      title="Start a study session"
      onClose={onClose}
      className="hv-study-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={starting}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-study-start-${formId}`} loading={starting} disabled={!subjects.length}>
            Start focus timer
          </Button>
        </>
      }
    >
      {subjects.length ? (
        <form id={`hv-study-start-${formId}`} className="hv-study-form" onSubmit={submit}>
          <div className="hv-form-grid">
            <Field label="Subject" as="select" value={form.subject_id} onChange={(event) => set({ subject_id: event.target.value, topic_id: '' })} required>
              {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            </Field>
            <Field label="Topic (optional)" as="select" value={form.topic_id} onChange={(event) => set({ topic_id: event.target.value })} disabled={loadingTopics}>
              <option value="">No specific topic</option>
              {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
            </Field>
            <Field label="Focus duration (minutes)" type="number" min="1" max="180" value={form.duration_minutes} onChange={(event) => set({ duration_minutes: event.target.value })} required />
          </div>
          <Field label="Session notes (optional)" as="textarea" value={form.notes} onChange={(event) => set({ notes: event.target.value })} maxLength={500} rows={2} />
          {topicError && <p className="hv-study-form__error" role="alert">{topicError}</p>}
        </form>
      ) : (
        <p className="hv-study-empty">Create a subject first, then you can start a study session.</p>
      )}
    </Modal>
  );
}
