import { useEffect, useId, useState } from 'react';
import { api } from '../../services/api';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';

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

function countAdvanced(form) {
  let count = 0;
  if (form.exam_id) count += 1;
  if (form.topic_id) count += 1;
  if (form.status !== 'planned') count += 1;
  if (form.notes.trim()) count += 1;
  return count;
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
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) {
      setErrors({});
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
    if (!form.subject_id) nextErrors.subject_id = 'Choose a subject.';
    if (!form.planned_date) nextErrors.planned_date = 'Choose a study date.';
    const mins = Number(form.planned_min);
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
      nextErrors.planned_min = 'Enter a duration between 1 and 1440 minutes.';
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    onSave({
      subject_id: Number(form.subject_id),
      topic_id: form.topic_id ? Number(form.topic_id) : null,
      exam_id: form.exam_id ? Number(form.exam_id) : null,
      planned_date: form.planned_date,
      planned_min: Math.round(mins),
      status: form.status,
      notes: form.notes.trim() || null,
    });
  };

  const advCount = countAdvanced(form);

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
      <form id={`hv-study-plan-${formId}`} className="hv-study-form" onSubmit={submit} noValidate>
        <div className="hv-form-grid">
          <Field
            label="Subject"
            as="select"
            value={form.subject_id}
            onChange={(event) => set({ subject_id: event.target.value, topic_id: '', exam_id: '' })}
            error={errors.subject_id}
            required
          >
            <option value="" disabled>Select subject</option>
            {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
          </Field>
          <Field
            label="Study date"
            type="date"
            value={form.planned_date}
            onChange={(event) => set({ planned_date: event.target.value })}
            error={errors.planned_date}
            required
          />
          <Field
            label="Duration (minutes)"
            type="number"
            min="1"
            max="1440"
            placeholder="45"
            value={form.planned_min}
            onChange={(event) => set({ planned_min: event.target.value })}
            error={errors.planned_min}
            required
          />
        </div>
        <AdvancedOptions defaultOpen={Boolean((plan || initialExamId) && advCount > 0)} summary={advCount > 0 ? `${advCount} set` : 'Exam link, topic, status, notes'}>
          <div className="hv-form-grid">
            <Field
              label="Exam"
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
            <Field label="Topic" as="select" value={form.topic_id} onChange={(event) => set({ topic_id: event.target.value })} disabled={!form.subject_id || loadingTopics}>
              <option value="">No specific topic</option>
              {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
            </Field>
            <Field label="Status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
              <option value="planned">Planned</option>
              <option value="done">Done</option>
              <option value="skipped">Skipped</option>
            </Field>
          </div>
          <Field label="Notes" as="textarea" placeholder="What you want to focus on" value={form.notes} onChange={(event) => set({ notes: event.target.value })} maxLength={500} rows={2} />
          {topicError && <p className="hv-study-form__error" role="alert">{topicError}</p>}
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
