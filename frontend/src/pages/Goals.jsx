import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Archive, CalendarDays, CheckCircle2, Flag, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { formatTaskDate, localDateString } from '../utils/taskDates';
import { Card } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { MetricStrip, Metric } from '../components/ui/MetricStrip';
import SegmentedTabs from '../components/ui/SegmentedTabs';
import { ProgressBar } from '../components/ui/Progress';
import { ConfirmDialog } from '../components/ui/Modal';
import GoalFormModal from '../components/goals/GoalFormModal';
import HintBanner from '../components/ui/HintBanner';
import './Goals.css';

const STATUSES = [
  ['', 'All statuses'],
  ['active', 'Active'],
  ['paused', 'Paused'],
  ['completed', 'Completed'],
  ['abandoned', 'Abandoned'],
];
const STATUS_LABELS = Object.fromEntries(STATUSES.filter(([value]) => value).map(([value, label]) => [value, label]));
const PRIORITY_TONE = { urgent: 'danger', high: 'primary', low: 'success' };

function GoalCard({ goal, today, busy, onEdit, onArchive, onDelete }) {
  const isOverdue = goal.status === 'active' && goal.deadline && goal.deadline < today && !goal.archived_at;
  const progress = Number(goal.progress_percent) || 0;
  return (
    <article className={`hv-goal-card ${isOverdue ? 'is-overdue' : ''}`}>
      <div className="hv-goal-card__top">
        <div className="hv-goal-card__identity">
          <Flag size={16} aria-hidden />
          <div>
            <Link to={`/goals/${goal.id}`} className="hv-goal-card__title">{goal.title}</Link>
            <div className="hv-goal-card__badges">
              <Badge tone={goal.status === 'completed' ? 'success' : goal.status === 'paused' ? 'warning' : undefined}>
                {goal.archived_at ? 'Archived' : STATUS_LABELS[goal.status] || goal.status}
              </Badge>
              <Badge>{goal.goal_type === 'long_term' ? 'Long-term' : 'Short-term'}</Badge>
              <Badge tone={PRIORITY_TONE[goal.priority]}>{goal.priority}</Badge>
            </div>
          </div>
        </div>
        <div className="hv-goal-card__actions">
          {!goal.archived_at && goal.status !== 'completed' && (
            <Button variant="ghost" size="sm" iconOnly onClick={() => onEdit(goal)} aria-label={`Edit ${goal.title}`} disabled={busy}>
              <Pencil size={15} aria-hidden />
            </Button>
          )}
          {goal.status === 'completed' && (
            <Button variant="ghost" size="sm" iconOnly onClick={() => onArchive(goal)} aria-label={goal.archived_at ? `Restore ${goal.title}` : `Archive ${goal.title}`} disabled={busy}>
              {goal.archived_at ? <RotateCcw size={15} aria-hidden /> : <Archive size={15} aria-hidden />}
            </Button>
          )}
          <Button variant="ghost" size="sm" iconOnly onClick={() => onDelete(goal)} aria-label={`Delete ${goal.title}`} disabled={busy}>
            <Trash2 size={15} aria-hidden />
          </Button>
        </div>
      </div>
      {goal.description && <p className="hv-goal-card__description">{goal.description}</p>}
      <div className="hv-goal-card__meta">
        {goal.category && <Badge>{goal.category}</Badge>}
        {goal.deadline && (
          <span className={isOverdue ? 'is-overdue' : ''}>
            <CalendarDays size={13} aria-hidden />
            {isOverdue ? 'Overdue' : 'Target'} {formatTaskDate(goal.deadline)}
          </span>
        )}
      </div>
      <div className="hv-goal-progress">
        <div>
          <strong>{progress}%</strong>
          <span>{goal.progress_method === 'milestones' ? 'Milestones' : 'Manual'}</span>
        </div>
        <ProgressBar
          value={progress}
          max={100}
          size="sm"
          tone={isOverdue ? 'danger' : goal.status === 'completed' ? 'success' : undefined}
          label={`${goal.title} progress`}
        />
        {goal.progress_method === 'milestones' && (
          <small>{goal.completed_milestones} of {goal.total_milestones} milestones complete</small>
        )}
        {goal.progress_method === 'manual' && goal.target_value && (
          <small>{goal.current_value || '0'} / {goal.target_value}{goal.unit ? ` ${goal.unit}` : ''}</small>
        )}
      </div>
      <Link className="hv-goal-card__open" to={`/goals/${goal.id}`}>Open goal <span aria-hidden>→</span></Link>
    </article>
  );
}

export default function Goals() {
  const { profile } = useAuth();
  const toast = useToast();
  const [goals, setGoals] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [timeline, setTimeline] = useState('');
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyGoalId, setBusyGoalId] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setGoals((await api.get('/goals?include_archived=true')).goals);
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveGoal = async (data) => {
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/goals/${editing.id}`, data);
        toast.success('Goal updated.');
      } else {
        await api.post('/goals', data);
        toast.success('Goal created.');
      }
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const archiveGoal = async (goal) => {
    setBusyGoalId(goal.id);
    try {
      if (goal.archived_at) {
        await api.post(`/goals/${goal.id}/restore`, {});
        toast.success('Goal restored.');
      } else {
        await api.post(`/goals/${goal.id}/archive`, {});
        toast.success('Goal archived.');
      }
      await load();
    } catch (actionError) {
      toast.error(actionError.message);
    } finally {
      setBusyGoalId(null);
    }
  };

  const deleteGoal = async () => {
    if (!deleting) return;
    setBusyGoalId(deleting.id);
    try {
      await api.delete(`/goals/${deleting.id}`);
      toast.success('Goal deleted. Related tasks were kept.');
      setDeleting(null);
      await load();
    } catch (deleteError) {
      toast.error(deleteError.message);
    } finally {
      setBusyGoalId(null);
    }
  };

  const today = localDateString(profile.user.timezone);
  const currentCount = useMemo(() => (goals || []).filter((g) => !g.archived_at).length, [goals]);
  const archivedCount = useMemo(() => (goals || []).filter((g) => Boolean(g.archived_at)).length, [goals]);

  const filteredGoals = useMemo(() => {
    if (!goals) return [];
    const term = search.trim().toLocaleLowerCase();
    const throughDate = new Date(`${today}T00:00:00.000Z`);
    throughDate.setUTCDate(throughDate.getUTCDate() + 30);
    const upcomingLimit = throughDate.toISOString().slice(0, 10);
    return goals.filter((goal) => (
      Boolean(goal.archived_at) === showArchived &&
      (!status || goal.status === status) &&
      (!priority || goal.priority === priority) &&
      (!timeline || (goal.status === 'active' && !goal.archived_at && (timeline === 'overdue'
        ? Boolean(goal.deadline && goal.deadline < today)
        : Boolean(goal.deadline && goal.deadline >= today && goal.deadline <= upcomingLimit)))) &&
      (!term || [goal.title, goal.description, goal.category].some((value) => value?.toLocaleLowerCase().includes(term)))
    ));
  }, [goals, priority, search, showArchived, status, timeline, today]);

  const activeCount = goals?.filter((goal) => goal.status === 'active' && !goal.archived_at).length || 0;
  const completedCount = goals?.filter((goal) => goal.status === 'completed').length || 0;
  const overdueCount = goals?.filter((goal) => goal.status === 'active' && !goal.archived_at && goal.deadline && goal.deadline < today).length || 0;

  return (
    <div className="hv-goal-page">
      <div className="hv-page-head">
        <div>
          <h1 className="hv-display">Goals</h1>
          <p>Make meaningful progress at a pace that works for you.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>New goal</Button>
      </div>

      <HintBanner
        id="goals-intro"
        title="Track outcomes with milestones"
        text="Open any goal to add milestones or link tasks. Completing milestones updates your overall progress automatically."
      />

      {goals && (
        <MetricStrip label="Goal overview">
          <Metric label="Active goals" value={activeCount} tone="primary" />
          <Metric label="Completed" value={completedCount} tone={completedCount > 0 ? 'success' : undefined} />
          <Metric label="Overdue" value={overdueCount} tone={overdueCount > 0 ? 'danger' : undefined} />
        </MetricStrip>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--s-3)' }}>
        <SegmentedTabs
          label="Goal collection"
          value={showArchived ? 'archived' : 'current'}
          onChange={(val) => setShowArchived(val === 'archived')}
          tabs={[
            { value: 'current', label: 'Current', count: currentCount },
            { value: 'archived', label: 'Archived', count: archivedCount },
          ]}
        />
      </div>

      <div className="hv-goal-filters">
        <Field label="Search goals" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Title, description or category" />
        <Field label="Status" as="select" value={status} onChange={(event) => setStatus(event.target.value)}>
          {STATUSES.map(([value, label]) => <option key={value || 'all'} value={value}>{label}</option>)}
        </Field>
        <Field label="Priority" as="select" value={priority} onChange={(event) => setPriority(event.target.value)}>
          <option value="">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </Field>
        <Field label="Timeline" as="select" value={timeline} onChange={(event) => setTimeline(event.target.value)}>
          <option value="">All dates</option><option value="upcoming">Upcoming · 30 days</option><option value="overdue">Overdue</option>
        </Field>
      </div>

      {error ? (
        <Card><EmptyState icon={AlertTriangle} title="Couldn't load goals" text={error.message} action={<Button variant="primary" onClick={load}>Try again</Button>} /></Card>
      ) : !goals ? (
        <div className="hv-goal-grid" aria-busy="true">{[0, 1, 2].map((item) => <Skeleton key={item} height={190} />)}</div>
      ) : filteredGoals.length ? (
        <div className="hv-goal-grid">
          {filteredGoals.map((goal) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              today={today}
              busy={busyGoalId === goal.id}
              onEdit={(item) => { setEditing(item); setFormOpen(true); }}
              onArchive={archiveGoal}
              onDelete={setDeleting}
            />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={search || status || priority || timeline || showArchived ? Search : CheckCircle2}
            title={search || status || priority || timeline ? 'No matching goals' : showArchived ? 'No archived goals' : 'No goals yet'}
            text={search || status || priority || timeline ? 'Try another search or filter.' : showArchived ? 'Completed goals you archive will appear here.' : 'Create a goal to define a target and track your progress.'}
            action={!search && !status && !priority && !timeline && !showArchived ? <Button variant="primary" onClick={() => { setEditing(null); setFormOpen(true); }}>Create your first goal</Button> : undefined}
          />
        </Card>
      )}

      <GoalFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        goal={editing}
        onSave={saveGoal}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title="Delete goal?"
        message={deleting ? `Delete “${deleting.title}” and its milestones? Related tasks will remain, but will no longer be linked to this goal.` : ''}
        confirmLabel="Delete goal"
        danger
        loading={busyGoalId === deleting?.id}
        onConfirm={deleteGoal}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
