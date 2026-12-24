import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';

const EMPTY_PROJECT = {
  name: '',
  description: '',
  start_date: '',
  deadline: '',
  category: '',
  priority: 'medium',
  status: 'active',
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
    status: project.status === 'archived' ? 'active' : project.status || 'active',
    color: colorInputValue(project.color),
  };
}

function countAdvanced(form, project, initialColorInput) {
  let count = 0;
  if (form.description.trim()) count += 1;
  if (form.start_date) count += 1;
  if (form.priority !== 'medium') count += 1;
  if (project?.status !== 'archived' && form.status !== 'active') count += 1;
  if (form.category.trim()) count += 1;
  if (project?.color && form.color !== EMPTY_PROJECT.color) count += 1;
  else if (!project && form.color !== initialColorInput) count += 1;
  return count;
}

export default function ProjectFormModal({ open, onClose, project, onSave, saving = false }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_PROJECT);
  const [originalColor, setOriginalColor] = useState(null);
  const [initialColorInput, setInitialColorInput] = useState(EMPTY_PROJECT.color);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) {
      const values = projectValues(project);
      setForm(values);
      setOriginalColor(project?.color || null);
      setInitialColorInput(values.color);
      setErrors({});
    }
  }, [open, project]);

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
    if (!form.name.trim()) nextErrors.name = 'Enter a project title.';
    if (form.start_date && form.deadline && form.start_date > form.deadline) {
      nextErrors.deadline = 'Deadline must be on or after the start date.';
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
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

  const advCount = countAdvanced(form, project, initialColorInput);
  const advSummary = advCount > 0 ? `${advCount} set` : 'Details, status, priority, color';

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
      <form id={`hv-project-form-${formId}`} className="hv-project-form" onSubmit={submit} noValidate>
        <Field
          label="Project title"
          placeholder="e.g. Portfolio website, Q2 launch"
          value={form.name}
          onChange={(event) => set({ name: event.target.value })}
          maxLength={160}
          required
          autoComplete="off"
          error={errors.name}
        />
        <Field
          label="Deadline"
          type="date"
          value={form.deadline}
          onChange={(event) => set({ deadline: event.target.value })}
          hint="Optional. New projects start as Active."
          error={errors.deadline}
        />
        <AdvancedOptions defaultOpen={Boolean(project && advCount > 0)} summary={advSummary}>
          <Field
            label="Description"
            as="textarea"
            placeholder="Scope, goals, or key links"
            value={form.description}
            onChange={(event) => set({ description: event.target.value })}
            maxLength={10000}
            rows={2}
          />
          <div className="hv-form-grid">
            <Field label="Start date" type="date" value={form.start_date} onChange={(event) => set({ start_date: event.target.value })} />
            <Field label="Priority" as="select" value={form.priority} onChange={(event) => set({ priority: event.target.value })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Field>
            {project?.status !== 'archived' && (
              <Field label="Status" as="select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
                <option value="planning">Planning</option>
                <option value="active">Active</option>
                <option value="on_hold">On Hold</option>
                <option value="completed">Completed</option>
              </Field>
            )}
            <Field
              label="Category"
              placeholder="e.g. Work, Study, Personal"
              value={form.category}
              onChange={(event) => set({ category: event.target.value })}
              maxLength={60}
            />
            <Field label="Project color" type="color" value={form.color} onChange={(event) => set({ color: event.target.value })} />
          </div>
        </AdvancedOptions>
      </form>
    </Modal>
  );
}
