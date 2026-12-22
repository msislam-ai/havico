import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';

const EMPTY_PROJECT = {
  name: '',
  description: '',
  start_date: '',
  deadline: '',
  category: '',
  priority: 'medium',
  status: 'planning',
  color: '#5965e8',
};

function colorInputValue(color) {
  if (/^#[\da-fA-F]{3}$/.test(color || '')) {
    return `#${color.slice(1).split('').map((digit) => `${digit}${digit}`).join('')}`;
  }
  if (/^#(?:[\da-fA-F]{6}|[\da-fA-F]{8})$/.test(color || '')) return color.slice(0, 7);
  return EMPTY_PROJECT.color;
}

function projectValues(project) {
  if (!project) return EMPTY_PROJECT;
  return {
    name: project.name || '',
    description: project.description || '',
    start_date: project.start_date || '',
    deadline: project.deadline || '',
    category: project.category || '',
    priority: project.priority || 'medium',
    status: project.status === 'archived' ? 'active' : project.status || 'planning',
    color: colorInputValue(project.color),
  };
}

export default function ProjectFormModal({ open, onClose, project, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_PROJECT);
  const [originalColor, setOriginalColor] = useState(null);
  const [initialColorInput, setInitialColorInput] = useState(EMPTY_PROJECT.color);

  useEffect(() => {
    if (open) {
      const values = projectValues(project);
      setForm(values);
      setOriginalColor(project?.color || null);
      setInitialColorInput(values.color);
    }
  }, [open, project]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    const data = {
      ...form,
      name: form.name.trim(),
      description: form.description.trim() || null,
      category: form.category.trim() || null,
      start_date: form.start_date || null,
      deadline: form.deadline || null,
      color: form.color === initialColorInput ? originalColor : form.color || null,
    };
    if (project?.status === 'archived') delete data.status;
    onSave(data);
  };

  return (
    <Modal
      open={open}
      title={project ? 'Edit project' : 'Create a project'}
      onClose={onClose}
      className="hv-project-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-project-form-${formId}`} loading={saving}>
            {project ? 'Save changes' : 'Create project'}
          </Button>
        </>
      }
    >
      <form id={`hv-project-form-${formId}`} className="hv-project-form" onSubmit={submit}>
        <Field label="Project title" value={form.name} onChange={(event) => set({ name: event.target.value })} maxLength={160} required autoComplete="off" />
        <Field label="Description" as="textarea" value={form.description} onChange={(event) => set({ description: event.target.value })} maxLength={10000} rows={3} />
        <div className="hv-form-grid">
          <Field label="Start date" type="date" value={form.start_date} onChange={(event) => set({ start_date: event.target.value })} />
          <Field label="Deadline" type="date" value={form.deadline} onChange={(event) => set({ deadline: event.target.value })} />
          <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
          </Field>
          {project?.status !== 'archived' && (
            <Field label="Status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
              <option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On Hold</option><option value="completed">Completed</option>
            </Field>
          )}
          <Field label="Category (optional)" value={form.category} onChange={(event) => set({ category: event.target.value })} maxLength={60} />
          <Field label="Project color" type="color" value={form.color} onChange={(event) => set({ color: event.target.value })} />
        </div>
      </form>
    </Modal>
  );
}
