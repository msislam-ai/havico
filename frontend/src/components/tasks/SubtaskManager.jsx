import { useCallback, useEffect, useState } from 'react';
import { Check, Circle, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Skeleton from '../ui/Skeleton';
import { ConfirmDialog } from '../ui/Modal';
import './SubtaskManager.css';

export default function SubtaskManager({ task, onChanged }) {
  const toast = useToast();
  const [subtasks, setSubtasks] = useState(null);
  const [error, setError] = useState(null);
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api.get(`/tasks/${task.id}/subtasks`);
      setSubtasks(result.subtasks);
      onChanged(task.id, result.subtasks);
    } catch (error) {
      setError(error);
    }
  }, [onChanged, task.id, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (action) => {
    setBusy(true);
    try {
      await action();
      await load();
      setTitle('');
      setEditing(null);
      setDeleting(null);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const completed = subtasks?.filter((item) => item.done).length || 0;
  const total = subtasks?.length || 0;
  const progress = total ? Math.round((completed / total) * 100) : 0;

  return (
    <div className="hv-subtasks">
      {error ? (
        <p className="hv-alert" role="alert">
          {error.message}{' '}
          <button type="button" className="hv-link-button" onClick={load}>Try again</button>
        </p>
      ) : subtasks ? (
        <>
          <div className="hv-subtasks__summary">
            <span>{completed} of {total} subtasks complete</span>
            <div className="hv-task-progress" role="progressbar" aria-label={`Subtask progress for ${task.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>
          {subtasks.length > 0 && (
            <ul className="hv-subtasks__list">
              {subtasks.map((subtask) => (
                <li key={subtask.id}>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    disabled={busy}
                    onClick={() => save(() => api.patch(`/tasks/${task.id}/subtasks/${subtask.id}`, { done: !subtask.done }))}
                    aria-label={`${subtask.done ? 'Reopen' : 'Complete'} ${subtask.title}`}
                  >
                    {subtask.done ? <Check size={16} aria-hidden /> : <Circle size={16} aria-hidden />}
                  </Button>
                  {editing?.id === subtask.id ? (
                    <form
                      className="hv-subtasks__edit"
                      onSubmit={(event) => {
                        event.preventDefault();
                        save(() => api.patch(`/tasks/${task.id}/subtasks/${subtask.id}`, { title: editing.title.trim() }));
                      }}
                    >
                      <Field
                        label={`Edit ${subtask.title}`}
                        value={editing.title}
                        onChange={(event) => setEditing({ ...editing, title: event.target.value })}
                        maxLength={255}
                        required
                      />
                      <Button type="submit" size="sm" variant="primary" disabled={busy || !editing.title.trim()}>Save</Button>
                    </form>
                  ) : (
                    <>
                      <span className={subtask.done ? 'is-completed' : ''}>{subtask.title}</span>
                      <div className="hv-subtasks__actions">
                        <Button variant="ghost" size="sm" iconOnly disabled={busy} onClick={() => setEditing({ id: subtask.id, title: subtask.title })} aria-label={`Edit ${subtask.title}`}><Pencil size={14} aria-hidden /></Button>
                        <Button variant="ghost" size="sm" iconOnly disabled={busy} onClick={() => setDeleting(subtask)} aria-label={`Delete ${subtask.title}`}><Trash2 size={14} aria-hidden /></Button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <form
            className="hv-subtasks__add"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) save(() => api.post(`/tasks/${task.id}/subtasks`, { title: title.trim() }));
            }}
          >
            <Field label={`Add a subtask to ${task.title}`} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={255} required />
            <Button type="submit" size="sm" variant="secondary" icon={Plus} disabled={busy || !title.trim()}>Add</Button>
          </form>
        </>
      ) : (
        <div aria-busy="true"><Skeleton height={24} /><Skeleton height={12} style={{ marginTop: 8 }} /></div>
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Delete subtask?"
        message={deleting ? `“${deleting.title}” will be deleted.` : ''}
        confirmLabel="Delete subtask"
        danger
        loading={busy}
        onConfirm={() => deleting && save(() => api.delete(`/tasks/${task.id}/subtasks/${deleting.id}`))}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
