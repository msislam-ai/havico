import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';
import { localDateString } from '../../utils/taskDates';

const EMPTY_TASK = {
  title: '',
  description: '',
  priority: 'medium',
  status: 'pending',
  due_date: '',
  estimated_min: '',
  category: '',
  project_id: '',
};

function taskFormValues(task, projectId, timeZone) {
  if (!task) {
    return {
      ...EMPTY_TASK,
      due_date: localDateString(timeZone),
      project_id: projectId ? String(projectId) : '',
    };
  }
  return {
    title: task.title || '',
    description: task.description || '',
    priority: task.priority || 'medium',
    status: task.status || 'pending',
    due_date: task.due_date || '',
    estimated_min: task.estimated_min == null ? '' : String(task.estimated_min),
    category: task.category || '',
    project_id: task.project_id == null ? '' : String(task.project_id),
  };
}

function countAdvanced(form, lockProject, projectId) {
  let count = 0;
  if (form.description.trim()) count += 1;
  if (form.status && form.status !== 'pending') count += 1;
  if (form.estimated_min !== '') count += 1;
  if (form.category.trim()) count += 1;
  if (!lockProject && form.project_id && form.project_id !== String(projectId || '')) count += 1;
  return count;
}

export default function TaskFormModal({
  open,
  onClose,
  task,
  onSave,
  saving = false,
  projects,
  projectId,
  lockProject = false,
  timeZone,
}) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_TASK);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) {
      setForm(taskFormValues(task, projectId, timeZone));
      setErrors({});
    }
  }, [open, task, projectId, timeZone]);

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
    if (!form.title.trim()) nextErrors.title = 'Enter a task title.';
    if (form.estimated_min !== '') {
      const minutes = Number(form.estimated_min);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) {
        nextErrors.estimated_min = 'Enter a whole number between 5 and 1440 minutes.';
      }
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    onSave({
      ...form,
      title: form.title.trim(),
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      due_date: form.due_date || null,
      estimated_min: form.estimated_min === '' ? null : Number(form.estimated_min),
      project_id: lockProject ? projectId || null : form.project_id || null,
    });
  };

  const advCount = countAdvanced(form, lockProject, projectId);
  const advSummary = advCount > 0 ? `${advCount} set` : 'Notes, status, estimate, project';

  return (
    <Modal
      open={open}
      title={task ? 'Edit task' : 'Add a task'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`havico-task-form-${formId}`} loading={saving}>
            {task ? 'Save changes' : 'Create task'}
          </Button>
        </>
      }
    >
      <form id={`havico-task-form-${formId}`} className="hv-task-form" onSubmit={submit} noValidate>
        <Field
          label="Title"
          value={form.title}
          placeholder="e.g. Finish chapter 4 summary"
          onChange={(event) => set({ title: event.target.value })}
          maxLength={255}
          required
          autoComplete="off"
          error={errors.title}
        />
        <div className="hv-form-grid">
          <Field
            label="Due date"
            type="date"
            value={form.due_date || ''}
            onChange={(event) => set({ due_date: event.target.value })}
            hint="Leave blank if there is no deadline."
          />
          <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </Field>
        </div>
        <AdvancedOptions defaultOpen={Boolean(task && advCount > 0)} summary={advSummary}>
          <Field
            label="Description"
            as="textarea"
            placeholder="Add details, links, or checklist notes"
            value={form.description || ''}
            onChange={(event) => set({ description: event.target.value })}
            maxLength={10000}
            rows={3}
          />
          <div className="hv-form-grid">
            <Field label="Status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="in_review">In Review</option>
              <option value="completed">Completed</option>
            </Field>
            <Field
              label="Estimate (minutes)"
              type="number"
              placeholder="e.g. 30"
              min={5}
              max={1440}
              value={form.estimated_min}
              onChange={(event) => set({ estimated_min: event.target.value })}
              error={errors.estimated_min}
            />
            <Field
              label="Category"
              placeholder="e.g. Study, Work, Personal"
              value={form.category || ''}
              onChange={(event) => set({ category: event.target.value })}
              maxLength={60}
            />
            {(projects !== undefined || projectId !== undefined) && (
              <Field
                label="Project"
                as="select"
                value={lockProject ? String(projectId || '') : form.project_id}
                onChange={(event) => set({ project_id: event.target.value })}
                disabled={lockProject}
              >
                {!lockProject && <option value="">No project</option>}
                {(projects || []).map((project) => {
                  const isCurrent = String(project.id) === String(task?.project_id || projectId || '');
                  return (
                    <option
                      key={project.id}
                      value={String(project.id)}
                      disabled={project.status === 'archived' && !isCurrent}
                    >
                      {project.name}{project.status === 'archived' ? ' (archived)' : ''}
                    </option>
                  );
                })}
              </Field>
            )}
          </div>
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
