import { useEffect, useId, useState } from 'react';
import { api } from '../../services/api';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

function emptyPlan(date, subjectId = '', examId = '') {
  return {
    subject_id: subjectId ? String(subjectId) : '',
    topic_id: '',
    exam_id: examId ? String(examId) : '',
    planned_date: date,
    planned_min: 45,
    status: 'planned',
    notes: '',
  };
}

export default function StudyPlanModal({
  open,
  onClose,
  plan,
  subjects,
  exams = [],
  initialExamId = null,
  date,
  onSave,
  saving = false,
}) {
  const formId = useId();
  const [form, setForm] = useState(emptyPlan(date));
  const [topics, setTopics] = useState([]);
  const [topicError, setTopicError] = useState(null);
  const [loadingTopics, setLoadingTopics] = useState(false);

  useEffect(() => {
    if (open) {
      const examId = plan?.exam_id ?? initialExamId;
      const selectedExam = exams.find((exam) => exam.id === Number(examId));
      setForm(plan ? {
        subject_id: String(plan.subject_id),
        topic_id: plan.topic_id ? String(plan.topic_id) : '',
        exam_id: plan.exam_id ? String(plan.exam_id) : '',
        planned_date: plan.planned_date,
        planned_min: plan.planned_min,
        status: plan.status,
        notes: plan.notes || '',
      } : emptyPlan(date, selectedExam?.subject_id || subjects[0]?.id, selectedExam?.id));
    }
  }, [open, plan, date, subjects, exams, initialExamId]);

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
    onSave({
      subject_id: Number(form.subject_id),
      topic_id: form.topic_id ? Number(form.topic_id) : null,
      exam_id: form.exam_id ? Number(form.exam_id) : null,
      planned_date: form.planned_date,
      planned_min: Number(form.planned_min),
      status: form.status,
      notes: form.notes.trim() || null,
    });
  };

  return (
    <Modal
      open={open}
      title={plan ? 'Edit planned study block' : 'Plan a study block'}
      onClose={onClose}
      className="hv-study-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-study-plan-${formId}`} loading={saving}>
            {plan ? 'Save changes' : 'Add plan'}
          </Button>
        </>
      }
    >
      <form id={`hv-study-plan-${formId}`} className="hv-study-form" onSubmit={submit}>
        <div className="hv-form-grid">
          <Field label="Subject" as="select" value={form.subject_id} onChange={(event) => set({ subject_id: event.target.value, topic_id: '', exam_id: '' })} required>
            <option value="" disabled>Select subject</option>
            {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
          </Field>
          <Field
            label="Exam (optional)"
            as="select"
            value={form.exam_id}
            onChange={(event) => {
              const exam = exams.find((item) => item.id === Number(event.target.value));
              set({
                exam_id: event.target.value,
                subject_id: exam?.subject_id ? String(exam.subject_id) : form.subject_id,
                topic_id: '',
              });
            }}
          >
            <option value="">Not linked to an exam</option>
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id} disabled={!exam.subject_id}>
                {exam.title}{exam.subject_name ? ` · ${exam.subject_name}` : ' · Add a subject to link'}
              </option>
            ))}
          </Field>
          <Field label="Topic (optional)" as="select" value={form.topic_id} onChange={(event) => set({ topic_id: event.target.value })} disabled={!form.subject_id || loadingTopics}>
            <option value="">No specific topic</option>
            {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
          </Field>
          <Field label="Study date" type="date" value={form.planned_date} onChange={(event) => set({ planned_date: event.target.value })} required />
          <Field label="Planned duration (minutes)" type="number" min="1" max="1440" value={form.planned_min} onChange={(event) => set({ planned_min: event.target.value })} required />
          <Field label="Plan status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
            <option value="planned">Planned</option><option value="done">Done</option><option value="skipped">Skipped</option>
          </Field>
        </div>
        <Field label="Notes (optional)" as="textarea" value={form.notes} onChange={(event) => set({ notes: event.target.value })} maxLength={500} rows={2} />
        {topicError && <p className="hv-study-form__error" role="alert">{topicError}</p>}
      </form>
    </Modal>
  );
}
