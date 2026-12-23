import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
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

  useEffect(() => {
    if (open) {
      setForm(taskFormValues(task, projectId, timeZone));
    }
  }, [open, task, projectId, timeZone]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    onSave({
      ...form,
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      due_date: form.due_date || null,
      estimated_min: form.estimated_min === '' ? null : Number(form.estimated_min),
      project_id: lockProject ? projectId || null : form.project_id || null,
    });
  };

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
      <form id={`havico-task-form-${formId}`} className="hv-task-form" onSubmit={submit}>
        <Field
          label="Title"
          value={form.title}
          onChange={(event) => set({ title: event.target.value })}
          maxLength={255}
          required
          autoComplete="off"
        />
        <Field
          label="Description"
          as="textarea"
          value={form.description || ''}
          onChange={(event) => set({ description: event.target.value })}
          maxLength={10000}
          rows={3}
        />
        <div className="hv-form-grid">
          <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </Field>
          <Field label="Status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="in_review">In Review</option>
            <option value="completed">Completed</option>
          </Field>
          <Field label="Due date" type="date" value={form.due_date || ''} onChange={(event) => set({ due_date: event.target.value })} />
          <Field
            label="Estimate (minutes)"
            type="number"
            min={5}
            max={1440}
            value={form.estimated_min}
            onChange={(event) => set({ estimated_min: event.target.value })}
          />
          <Field
            label="Category (optional)"
            value={form.category || ''}
            onChange={(event) => set({ category: event.target.value })}
            maxLength={60}
          />
          {(projects !== undefined || projectId !== undefined) && (
            <Field
              label="Project (optional)"
              as="select"
              value={lockProject ? String(projectId || '') : form.project_id}
              onChange={(event) => set({ project_id: event.target.value })}
              disabled={lockProject}
              className="full"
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
      </form>
    </Modal>
  );
}
