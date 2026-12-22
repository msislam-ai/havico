import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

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

export default function ExamFormModal({ open, onClose, exam, subjects, date, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(emptyExam(date));

  useEffect(() => {
    if (!open) return;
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

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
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
      <form id={`hv-exam-form-${formId}`} className="hv-exam-form" onSubmit={submit}>
        <div className="hv-form-grid">
          <Field label="Exam title" value={form.title} onChange={(event) => set({ title: event.target.value })} maxLength={200} required />
          <Field label="Subject (optional)" as="select" value={form.subject_id} onChange={(event) => set({ subject_id: event.target.value })}>
            <option value="">No subject</option>
            {subjects.filter((subject) => !subject.archived || subject.id === exam?.subject_id).map((subject) => (
              <option key={subject.id} value={subject.id} disabled={subject.archived}>
                {subject.name}{subject.archived ? ' (archived)' : ''}
              </option>
            ))}
          </Field>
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
            <option value="low">Low</option><option value="medium">Medium</option>
            <option value="high">High</option><option value="urgent">Urgent</option>
          </Field>
          <Field label="Exam date" type="date" value={form.exam_date} onChange={(event) => set({ exam_date: event.target.value })} required />
          <Field label="Exam time (optional)" type="time" value={form.exam_time} onChange={(event) => set({ exam_time: event.target.value })} />
          <Field label="Location (optional)" value={form.location} onChange={(event) => set({ location: event.target.value })} maxLength={255} />
          <Field label="Preparation status" as="select" value={form.preparation} onChange={(event) => set({ preparation: event.target.value })}>
            <option value="not_started">Not started</option>
            <option value="in_progress">In progress</option>
            <option value="ready">Ready</option>
          </Field>
          <Field
            label="Reminder days before (optional)"
            type="number"
            min="0"
            max="255"
            value={form.remind_days_before}
            onChange={(event) => set({ remind_days_before: event.target.value })}
            hint="Uses Havico's existing reminder and notification system."
          />
        </div>
        <Field label="Syllabus overview (optional)" as="textarea" value={form.syllabus} onChange={(event) => set({ syllabus: event.target.value })} rows={3} maxLength={20000} />
        <Field label="Instructions (optional)" as="textarea" value={form.instructions} onChange={(event) => set({ instructions: event.target.value })} rows={2} maxLength={20000} />
        <Field label="Private notes (optional)" as="textarea" value={form.notes} onChange={(event) => set({ notes: event.target.value })} rows={2} maxLength={20000} />
      </form>
    </Modal>
  );
}
