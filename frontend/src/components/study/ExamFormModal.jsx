import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';

function emptyExam(date) {
  return {
    subject_id: '',
    title: '',
    exam_type: 'other',
    exam_date: date,
    exam_time: '',
    location: '',
    priority: 'medium',
    preparation: 'not_started',
    remind_days_before: '',
    syllabus: '',
    instructions: '',
    notes: '',
  };
}

function countAdvanced(form) {
  let count = 0;
  if (form.exam_type !== 'other') count += 1;
  if (form.priority !== 'medium') count += 1;
  if (form.exam_time) count += 1;
  if (form.location.trim()) count += 1;
  if (form.preparation !== 'not_started') count += 1;
  if (form.remind_days_before !== '') count += 1;
  if (form.syllabus.trim()) count += 1;
  if (form.instructions.trim()) count += 1;
  if (form.notes.trim()) count += 1;
  return count;
}

export default function ExamFormModal({ open, onClose, exam, subjects, date, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(emptyExam(date));
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(exam ? {
      subject_id: exam.subject_id ? String(exam.subject_id) : '',
      title: exam.title,
      exam_type: exam.exam_type,
      exam_date: exam.exam_date,
      exam_time: exam.exam_time || '',
      location: exam.location || '',
      priority: exam.priority,
      preparation: exam.preparation,
      remind_days_before: exam.remind_days_before ?? '',
      syllabus: exam.syllabus || '',
      instructions: exam.instructions || '',
      notes: exam.notes || '',
    } : emptyExam(date));
  }, [open, exam, date]);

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
    if (!form.title.trim()) nextErrors.title = 'Enter an exam title.';
    if (!form.exam_date) nextErrors.exam_date = 'Choose an exam date.';
    if (form.remind_days_before !== '') {
      const days = Number(form.remind_days_before);
      if (!Number.isInteger(days) || days < 0 || days > 255) {
        nextErrors.remind_days_before = 'Enter a whole number from 0 to 255.';
      }
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    onSave({
      subject_id: form.subject_id ? Number(form.subject_id) : null,
      title: form.title.trim(),
      exam_type: form.exam_type,
      exam_date: form.exam_date,
      exam_time: form.exam_time || null,
      location: form.location.trim() || null,
      priority: form.priority,
      preparation: form.preparation,
      remind_days_before: form.remind_days_before === '' ? null : Number(form.remind_days_before),
      syllabus: form.syllabus.trim() || null,
      instructions: form.instructions.trim() || null,
      notes: form.notes.trim() || null,
    });
  };

  const advCount = countAdvanced(form);
  const advSummary = advCount > 0 ? `${advCount} set` : 'Type, time, location, reminder, syllabus';

  return (
    <Modal
      open={open}
      title={exam ? 'Edit exam' : 'Add exam'}
      onClose={onClose}
      className="hv-exam-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-exam-form-${formId}`} loading={saving}>
            {exam ? 'Save changes' : 'Create exam'}
          </Button>
        </>
      }
    >
      <form id={`hv-exam-form-${formId}`} className="hv-exam-form" onSubmit={submit} noValidate>
        <Field
          label="Exam title"
          placeholder="e.g. Calculus Midterm"
          value={form.title}
          onChange={(event) => set({ title: event.target.value })}
          maxLength={200}
          required
          autoComplete="off"
          error={errors.title}
        />
        <div className="hv-form-grid">
          <Field
            label="Exam date"
            type="date"
            value={form.exam_date}
            onChange={(event) => set({ exam_date: event.target.value })}
            error={errors.exam_date}
            required
          />
          <Field label="Subject" as="select" value={form.subject_id} onChange={(event) => set({ subject_id: event.target.value })}>
            <option value="">No subject</option>
            {subjects.filter((subject) => !subject.archived || subject.id === exam?.subject_id).map((subject) => (
              <option key={subject.id} value={subject.id} disabled={subject.archived}>
                {subject.name}{subject.archived ? ' (archived)' : ''}
              </option>
            ))}
          </Field>
        </div>
        <AdvancedOptions defaultOpen={Boolean((exam && advCount > 0) || errors.remind_days_before)} summary={advSummary}>
          <div className="hv-form-grid">
            <Field label="Exam type" as="select" value={form.exam_type} onChange={(event) => set({ exam_type: event.target.value })}>
              <option value="written">Written</option>
              <option value="oral">Oral</option>
              <option value="practical">Practical</option>
              <option value="quiz">Quiz</option>
              <option value="midterm">Midterm</option>
              <option value="final">Final</option>
              <option value="other">Other</option>
            </Field>
            <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Field>
            <Field label="Exam time" type="time" value={form.exam_time} onChange={(event) => set({ exam_time: event.target.value })} />
            <Field label="Location" placeholder="e.g. Hall B, Room 302" value={form.location} onChange={(event) => set({ location: event.target.value })} maxLength={255} />
            <Field label="Preparation status" as="select" value={form.preparation} onChange={(event) => set({ preparation: event.target.value })}>
              <option value="not_started">Not started</option>
              <option value="in_progress">In progress</option>
              <option value="ready">Ready</option>
            </Field>
            <Field
              label="Reminder days before"
              type="number"
              placeholder="e.g. 3"
              min="0"
              max="255"
              value={form.remind_days_before}
              onChange={(event) => set({ remind_days_before: event.target.value })}
              error={errors.remind_days_before}
            />
          </div>
          <Field label="Syllabus overview" as="textarea" placeholder="Key chapters or topics covered" value={form.syllabus} onChange={(event) => set({ syllabus: event.target.value })} rows={2} maxLength={20000} />
          <Field label="Instructions" as="textarea" placeholder="Allowed materials, format, or rules" value={form.instructions} onChange={(event) => set({ instructions: event.target.value })} rows={2} maxLength={20000} />
          <Field label="Private notes" as="textarea" placeholder="Personal study reminders" value={form.notes} onChange={(event) => set({ notes: event.target.value })} rows={2} maxLength={20000} />
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
