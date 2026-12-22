import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Archive, CalendarDays, Check, Circle, Clock3, Flag, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { formatTaskDate } from '../utils/taskDates';
import { formatDateTime } from '../utils/dateTime';
import { useAuth } from '../context/AuthContext';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import GoalFormModal from '../components/goals/GoalFormModal';
import GoalMilestoneModal from '../components/goals/GoalMilestoneModal';
import './Goals.css';

const PRIORITY_TONE = { urgent: 'danger', high: 'primary', low: 'success' };

function formatCompletion(value, timeZone) {
  if (!value) return '';
  return formatDateTime(`${value.replace(' ', 'T')}Z`, { timeZone });
}

export default function GoalDetail() {
  const { profile } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [milestoneModalOpen, setMilestoneModalOpen] = useState(false);
  const [editingMilestone, setEditingMilestone] = useState(null);
  const [manualValue, setManualValue] = useState('0');
  const [deleting, setDeleting] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const next = await api.get(`/goals/${id}`);
      setDetail(next);
      setManualValue(next.goal.current_value || '0');
    } catch (loadError) {
      setError(loadError);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const run = async (action, successMessage) => {
    setSaving(true);
    try {
      await action();
      toast.success(successMessage);
      await load();
      return true;
    } catch (actionError) {
      toast.error(actionError.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveGoal = async (data) => {
    if (await run(() => api.patch(`/goals/${id}`, data), 'Goal updated.')) setEditingGoal(false);
  };

  const saveProgress = async (event) => {
    event.preventDefault();
    await run(() => api.patch(`/goals/${id}/progress`, { current_value: manualValue }), 'Progress updated.');
  };

  const updateStatus = async (status, message) => {
    await run(() => api.patch(`/goals/${id}/status`, { status }), message);
  };

  const saveMilestone = async (data) => {
    const saved = await run(
      () => editingMilestone
        ? api.patch(`/goals/${id}/milestones/${editingMilestone.id}`, data)
        : api.post(`/goals/${id}/milestones`, data),
      editingMilestone ? 'Milestone updated.' : 'Milestone added.'
    );
    if (saved) {
      setMilestoneModalOpen(false);
      setEditingMilestone(null);
    }
  };

  const completeMilestone = async (milestone) => {
    await run(
      () => api.patch(`/goals/${id}/milestones/${milestone.id}`, { completed: true }),
      'Milestone completed.'
    );
  };

  const archiveGoal = async () => {
    if (!goal) return;
    await run(
      () => api.post(`/goals/${id}/${goal.archived_at ? 'restore' : 'archive'}`, {}),
      goal.archived_at ? 'Goal restored.' : 'Goal archived.'
    );
  };

  const deleteRecord = async () => {
    if (!deleting) return;
    setSaving(true);
    try {
      if (deleting.kind === 'goal') {
        await api.delete(`/goals/${id}`);
        toast.success('Goal deleted. Related tasks were kept.');
        navigate('/goals', { replace: true });
      } else {
        await api.delete(`/goals/${id}/milestones/${deleting.record.id}`);
        toast.success('Milestone deleted.');
        await load();
      }
      setDeleting(null);
    } catch (deleteError) {
      toast.error(deleteError.message);
    } finally {
      setSaving(false);
    }
  };

  const goal = detail?.goal;
  const progress = Number(goal?.progress_percent) || 0;
  const canEdit = goal && !goal.archived_at && goal.status !== 'completed';

  return (
    <>
      {error ? (
        <Card><EmptyState icon={AlertTriangle} title="Couldn't load this goal" text={error.message} action={<Button onClick={load}>Try again</Button>} /></Card>
      ) : !detail ? (
        <div aria-busy="true"><Skeleton height={380} /></div>
      ) : (
        <>
          <div className="hv-page-head hv-goal-detail-head">
            <div>
              <Link to="/goals" className="hv-goal-back">← All goals</Link>
              <div className="hv-goal-detail-title"><Flag size={19} aria-hidden /><h1>{goal.title}</h1></div>
              <div className="hv-goal-detail-badges">
                <Badge tone={goal.status === 'completed' ? 'success' : goal.status === 'paused' ? 'warning' : undefined}>
                  {goal.archived_at ? 'Archived' : goal.status}
                </Badge>
                <Badge>{goal.goal_type === 'long_term' ? 'Long-term' : 'Short-term'}</Badge>
                <Badge tone={PRIORITY_TONE[goal.priority]}>{goal.priority}</Badge>
                {goal.category && <Badge>{goal.category}</Badge>}
              </div>
            </div>
            <div className="hv-goal-detail-actions">
              {canEdit && <Button variant="secondary" icon={Pencil} onClick={() => setEditingGoal(true)} disabled={saving}>Edit</Button>}
              {canEdit && goal.status === 'active' && <Button variant="secondary" onClick={() => updateStatus('paused', 'Goal paused.')} disabled={saving}>Pause</Button>}
              {canEdit && goal.status === 'paused' && <Button variant="secondary" onClick={() => updateStatus('active', 'Goal resumed.')} disabled={saving}>Resume</Button>}
              {canEdit && <Button variant="primary" icon={Check} onClick={() => updateStatus('completed', 'Goal marked complete.')} disabled={saving}>Complete</Button>}
              {goal.status === 'completed' && <Button variant="secondary" icon={goal.archived_at ? RotateCcw : Archive} loading={saving} onClick={archiveGoal}>{goal.archived_at ? 'Restore' : 'Archive'}</Button>}
              <Button variant="danger" icon={Trash2} onClick={() => setDeleting({ kind: 'goal' })} disabled={saving}>Delete</Button>
            </div>
          </div>

          <div className="hv-goal-detail-grid">
            <section className="hv-goal-detail-main">
              <Card>
                <CardHeader><h2>Goal overview</h2></CardHeader>
                <CardBody>
                  {goal.description ? <p className="hv-goal-description">{goal.description}</p> : <p className="hv-muted">No description yet.</p>}
                  <div className="hv-goal-overview-meta">
                    <span><strong>Start date</strong>{goal.start_date ? formatTaskDate(goal.start_date) : 'Not set'}</span>
                    <span><strong>Target date</strong>{goal.deadline ? formatTaskDate(goal.deadline) : 'Not set'}</span>
                    <span><strong>Progress method</strong>{goal.progress_method === 'milestones' ? 'Milestone-calculated' : 'Manual'}</span>
                    <span><strong>Completion</strong>{goal.completed_at ? formatCompletion(goal.completed_at, profile.user.timezone) : 'Not completed'}</span>
                  </div>
                  <div className="hv-goal-progress hv-goal-progress--detail">
                    <div><strong>Tracked progress</strong><span>{progress}%</span></div>
                    <div className="hv-task-progress" role="progressbar" aria-label={`${goal.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                      <span style={{ width: `${progress}%` }} />
                    </div>
                    {goal.progress_method === 'milestones' ? (
                      <small>{goal.completed_milestones} of {goal.total_milestones} milestones complete</small>
                    ) : (
                      <small>{goal.current_value || '0'} / {goal.target_value || '0'}{goal.unit ? ` ${goal.unit}` : ''}</small>
                    )}
                  </div>
                  {goal.progress_method === 'manual' && canEdit && (
                    <form className="hv-goal-progress-form" onSubmit={saveProgress}>
                      <Field
                        label={`Update progress${goal.unit ? ` (${goal.unit})` : ''}`}
                        type="number"
                        min="0"
                        max={goal.target_value}
                        step="0.01"
                        value={manualValue}
                        onChange={(event) => setManualValue(event.target.value)}
                        required
                      />
                      <Button type="submit" variant="primary" loading={saving}>Save progress</Button>
                    </form>
                  )}
                  {goal.status === 'completed' && progress < 100 && (
                    <p className="hv-goal-note">This goal was marked complete while its tracked progress was {progress}%. The recorded progress method is unchanged.</p>
                  )}
                  {goal.archived_at && <div className="hv-goal-archived-note"><Archive size={15} aria-hidden /> Archived {formatCompletion(goal.archived_at, profile.user.timezone)}</div>}
                </CardBody>
              </Card>

              <Card>
                <CardHeader>
                  <div><h2>Milestones</h2><p className="hv-muted">{goal.completed_milestones} completed · {goal.total_milestones} total</p></div>
                  {canEdit && <Button variant="primary" size="sm" icon={Plus} onClick={() => { setEditingMilestone(null); setMilestoneModalOpen(true); }} disabled={saving}>Add milestone</Button>}
                </CardHeader>
                <CardBody>
                  {detail.milestones.length ? (
                    <ol className="hv-goal-milestones">
                      {detail.milestones.map((milestone) => (
                        <li key={milestone.id} className={milestone.completed ? 'is-completed' : ''}>
                          <span className="hv-goal-milestone__icon">{milestone.completed ? <Check size={15} aria-hidden /> : <Circle size={15} aria-hidden />}</span>
                          <div className="hv-goal-milestone__content">
                            <strong>{milestone.title}</strong>
                            <div className="hv-goal-milestone__meta">
                              {milestone.due_date && <span><CalendarDays size={13} aria-hidden /> Due {formatTaskDate(milestone.due_date)}</span>}
                              {milestone.target_value && <span>Target {milestone.target_value}</span>}
                              {milestone.completed && <span><Clock3 size={13} aria-hidden /> Completed {formatCompletion(milestone.completed_at, profile.user.timezone)}</span>}
                            </div>
                          </div>
                          {!milestone.completed && canEdit && (
                            <div className="hv-goal-milestone__actions">
                              <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditingMilestone(milestone); setMilestoneModalOpen(true); }} aria-label={`Edit ${milestone.title}`} disabled={saving}><Pencil size={14} aria-hidden /></Button>
                              <Button variant="ghost" size="sm" iconOnly onClick={() => setDeleting({ kind: 'milestone', record: milestone })} aria-label={`Delete ${milestone.title}`} disabled={saving}><Trash2 size={14} aria-hidden /></Button>
                              <Button variant="secondary" size="sm" onClick={() => completeMilestone(milestone)} disabled={saving}>Complete</Button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <EmptyState icon={Circle} title="No milestones yet" text={canEdit ? 'Add milestones to track progress through smaller steps.' : 'No milestones were recorded for this goal.'} />
                  )}
                </CardBody>
              </Card>
            </section>

            <aside className="hv-goal-detail-side">
              <Card>
                <CardHeader><h2>Progress tracking</h2></CardHeader>
                <CardBody>
                  <p>{goal.progress_method === 'milestones'
                    ? 'Progress is calculated from completed milestones. Manual progress updates are disabled.'
                    : 'Progress is entered manually and measured against the goal target.'}</p>
                  <p className="hv-goal-history-note">Completed milestones remain visible here with their completion dates, forming this goal’s milestone history.</p>
                </CardBody>
              </Card>
              <Card>
                <CardHeader><h2>Dates &amp; priority</h2></CardHeader>
                <CardBody>
                  <div className="hv-goal-dates">
                    <span><CalendarDays size={15} aria-hidden /><strong>Started</strong>{goal.start_date ? formatTaskDate(goal.start_date) : 'Not set'}</span>
                    <span><CalendarDays size={15} aria-hidden /><strong>Target</strong>{goal.deadline ? formatTaskDate(goal.deadline) : 'Not set'}</span>
                    <span><Flag size={15} aria-hidden /><strong>Priority</strong>{goal.priority}</span>
                  </div>
                </CardBody>
              </Card>
            </aside>
          </div>
        </>
      )}

      <GoalFormModal open={editingGoal} onClose={() => setEditingGoal(false)} goal={goal} onSave={saveGoal} saving={saving} />
      <GoalMilestoneModal
        open={milestoneModalOpen}
        onClose={() => setMilestoneModalOpen(false)}
        milestone={editingMilestone}
        onSave={saveMilestone}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title={deleting?.kind === 'goal' ? 'Delete goal?' : 'Delete milestone?'}
        message={deleting?.kind === 'goal'
          ? 'Delete this goal and its milestones? Related tasks will be kept and unlinked from the goal.'
          : deleting?.kind === 'milestone'
            ? `Delete milestone “${deleting.record.title}”? Completed milestones are retained as history.`
            : ''}
        confirmLabel={deleting?.kind === 'goal' ? 'Delete goal' : 'Delete milestone'}
        danger
        loading={saving}
        onConfirm={deleteRecord}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
