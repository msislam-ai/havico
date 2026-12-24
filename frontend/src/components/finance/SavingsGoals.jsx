import { useCallback, useEffect, useState } from 'react';
import { Archive, CalendarDays, History, Pencil, Plus, RotateCcw, TrendingUp } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';
import { CURRENCIES } from '../../config/navigation';
import { formatMoney } from '../../utils/finance';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Field from '../ui/Field';
import Skeleton from '../ui/Skeleton';
import Modal, { ConfirmDialog } from '../ui/Modal';
import './SavingsGoals.css';

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const newGoalForm = (currency = 'BDT') => ({ name: '', target_amount: '', currency, deadline: '' });
const newContributionForm = () => ({ amount: '', txn_date: today(), description: '' });

export default function SavingsGoals() {
  const toast = useToast();
  const [goals, setGoals] = useState(null);
  const [error, setError] = useState(null);
  const [preferredCurrency, setPreferredCurrency] = useState('BDT');
  const [showArchived, setShowArchived] = useState(false);
  const [goalModal, setGoalModal] = useState(false);
  const [editingGoal, setEditingGoal] = useState(null);
  const [goalForm, setGoalForm] = useState(newGoalForm());
  const [contributionModal, setContributionModal] = useState(false);
  const [contributionGoal, setContributionGoal] = useState(null);
  const [editingContribution, setEditingContribution] = useState(null);
  const [contributionForm, setContributionForm] = useState(newContributionForm());
  const [historyGoal, setHistoryGoal] = useState(null);
  const [contributions, setContributions] = useState([]);
  const [confirmGoal, setConfirmGoal] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.get('/finance/savings-goals?include_archived=true');
      setGoals(result.goals);
      setPreferredCurrency(result.preferred_currency || 'BDT');
      setError(null);
    } catch (loadError) {
      setError(loadError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openGoalModal = (goal = null) => {
    setEditingGoal(goal);
    setGoalForm(goal
      ? { name: goal.name, target_amount: goal.target_amount, currency: goal.currency, deadline: goal.deadline || '' }
      : newGoalForm(preferredCurrency));
    setGoalModal(true);
  };

  const saveGoal = async (event) => {
    event.preventDefault();
    setBusy(true);
    const body = { ...goalForm, deadline: goalForm.deadline || null };
    try {
      if (editingGoal) await api.patch(`/finance/savings-goals/${editingGoal.id}`, body);
      else await api.post('/finance/savings-goals', body);
      setGoalModal(false);
      toast.success(editingGoal ? 'Savings goal updated.' : 'Savings goal created.');
      await load();
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setBusy(false);
    }
  };

  const openContribution = (goal, contribution = null) => {
    setContributionGoal(goal);
    setEditingContribution(contribution);
    setContributionForm(contribution
      ? { amount: contribution.amount, txn_date: String(contribution.txn_date).slice(0, 10), description: contribution.description || '' }
      : newContributionForm());
    setContributionModal(true);
  };

  const saveContribution = async (event) => {
    event.preventDefault();
    if (!contributionGoal) return;
    setBusy(true);
    try {
      const body = { ...contributionForm, description: contributionForm.description || null };
      if (editingContribution) {
        await api.patch(`/finance/savings-goals/${contributionGoal.id}/contributions/${editingContribution.id}`, body);
      } else {
        await api.post(`/finance/savings-goals/${contributionGoal.id}/contributions`, body);
      }
      setContributionModal(false);
      toast.success(editingContribution ? 'Contribution updated.' : 'Contribution recorded.');
      await load();
      if (historyGoal?.id === contributionGoal.id) await loadHistory(contributionGoal);
    } catch (saveError) {
      toast.error(saveError.message);
    } finally {
      setBusy(false);
    }
  };

  const loadHistory = async (goal) => {
    try {
      const result = await api.get(`/finance/savings-goals/${goal.id}/contributions`);
      setContributions(result.contributions);
      setHistoryGoal(goal);
    } catch (historyError) {
      toast.error(historyError.message);
    }
  };

  const setArchived = async () => {
    if (!confirmGoal) return;
    setBusy(true);
    try {
      await api.patch(`/finance/savings-goals/${confirmGoal.id}/archive`, { archived: !confirmGoal.archived_at });
      setConfirmGoal(null);
      toast.success(confirmGoal.archived_at ? 'Savings goal restored.' : 'Savings goal archived.');
      await load();
    } catch (archiveError) {
      toast.error(archiveError.message);
    } finally {
      setBusy(false);
    }
  };

  const visibleGoals = (goals || []).filter((goal) => showArchived || !goal.archived_at);

  return (
    <>
      <Card className="hv-savings">
        <CardHeader>
          <div><h2>Savings goals</h2><p className="hv-muted">Contributions are tracked separately from spending.</p></div>
          <Button variant="ghost" size="sm" icon={Plus} onClick={() => openGoalModal()}>Add</Button>
        </CardHeader>
        <CardBody>
          <label className="hv-savings__archived">
            <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
            Show archived
          </label>
          {error ? (
            <EmptyState title="Couldn't load savings goals" text={error.message} action={<Button onClick={load}>Try again</Button>} />
          ) : !goals ? (
            <Skeleton height={150} />
          ) : visibleGoals.length ? (
            <div className="hv-savings__list">
              {visibleGoals.map((goal) => {
                const percent = Number(goal.progress_percent) || 0;
                const archived = Boolean(goal.archived_at);
                return (
                  <article className={`hv-savings-goal ${archived ? 'is-archived' : ''}`} key={goal.id}>
                    <div className="hv-savings-goal__head">
                      <div><strong>{goal.name}</strong>{archived && <Badge>Archived</Badge>}</div>
                      <div className="hv-savings-goal__actions">
                        <Button variant="ghost" size="sm" iconOnly onClick={() => openGoalModal(goal)} aria-label={`Edit ${goal.name}`}><Pencil size={15} aria-hidden /></Button>
                        <Button variant="ghost" size="sm" iconOnly onClick={() => setConfirmGoal(goal)} aria-label={archived ? `Restore ${goal.name}` : `Archive ${goal.name}`}>
                          {archived ? <RotateCcw size={15} aria-hidden /> : <Archive size={15} aria-hidden />}
                        </Button>
                      </div>
                    </div>
                    <div className="hv-savings-goal__amounts">
                      <span>Saved <strong>{formatMoney(goal.saved_amount, goal.currency)}</strong></span>
                      <span>Target <strong>{formatMoney(goal.target_amount, goal.currency)}</strong></span>
                    </div>
                    <div className="hv-savings-goal__progress" role="progressbar" aria-label={`${goal.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)}>
                      <span style={{ width: `${Math.min(100, percent)}%` }} />
                    </div>
                    <div className="hv-savings-goal__foot">
                      <span>{percent.toFixed(1)}% · {formatMoney(goal.remaining_amount, goal.currency)} remaining</span>
                      {goal.deadline && <span><CalendarDays size={13} aria-hidden /> {String(goal.deadline).slice(0, 10)}</span>}
                    </div>
                    <div className="hv-savings-goal__buttons">
                      {!archived && <Button variant="secondary" size="sm" icon={Plus} onClick={() => openContribution(goal)}>Add contribution</Button>}
                      <Button variant="ghost" size="sm" icon={History} onClick={() => historyGoal?.id === goal.id ? setHistoryGoal(null) : loadHistory(goal)}>
                        {historyGoal?.id === goal.id ? 'Hide history' : 'History'}
                      </Button>
                    </div>
                    {historyGoal?.id === goal.id && (
                      <div className="hv-savings-history">
                        <strong>Contribution history</strong>
                        {contributions.length ? contributions.map((item) => (
                          <div className="hv-savings-history__row" key={item.id}>
                            <span>{String(item.txn_date).slice(0, 10)}{item.description ? ` · ${item.description}` : ''}</span>
                            <strong>{formatMoney(item.amount, item.currency || goal.currency)}</strong>
                            <Button variant="ghost" size="sm" iconOnly onClick={() => openContribution(goal, item)} aria-label={`Edit contribution ${item.id}`}><Pencil size={14} aria-hidden /></Button>
                          </div>
                        )) : <p className="hv-muted">No contributions recorded yet.</p>}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState icon={TrendingUp} title="No savings goals yet" text="Set a target and track contributions toward it." action={<Button variant="primary" icon={Plus} onClick={() => openGoalModal()}>Create goal</Button>} />
          )}
        </CardBody>
      </Card>

      <Modal
        open={goalModal}
        title={editingGoal ? 'Edit savings goal' : 'Create savings goal'}
        onClose={() => setGoalModal(false)}
        actions={
          <>
            <Button onClick={() => setGoalModal(false)} disabled={busy}>Cancel</Button>
            <Button variant="primary" type="submit" form="hv-savings-goal-form" loading={busy}>
              {editingGoal ? 'Save changes' : 'Create goal'}
            </Button>
          </>
        }
      >
        <form id="hv-savings-goal-form" className="hv-savings__form" onSubmit={saveGoal}>
          <Field label="Goal name" placeholder="e.g. Emergency fund, New laptop" required maxLength={160} value={goalForm.name} onChange={(event) => setGoalForm({ ...goalForm, name: event.target.value })} />
          <Field label="Target amount" placeholder="0.00" type="number" min="0.01" step="0.01" required value={goalForm.target_amount} onChange={(event) => setGoalForm({ ...goalForm, target_amount: event.target.value })} />
          <Field label="Currency" as="select" value={goalForm.currency} disabled={Boolean(editingGoal && Number(editingGoal.contribution_count) > 0)} onChange={(event) => setGoalForm({ ...goalForm, currency: event.target.value })}>
            {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
          </Field>
          <Field label="Target date (optional)" type="date" value={goalForm.deadline} onChange={(event) => setGoalForm({ ...goalForm, deadline: event.target.value })} />
        </form>
      </Modal>

      <Modal
        open={contributionModal}
        title={editingContribution ? 'Edit contribution' : 'Add contribution'}
        onClose={() => setContributionModal(false)}
        actions={
          <>
            <Button onClick={() => setContributionModal(false)} disabled={busy}>Cancel</Button>
            <Button variant="primary" type="submit" form="hv-savings-contribution-form" loading={busy}>
              {editingContribution ? 'Save changes' : 'Record contribution'}
            </Button>
          </>
        }
      >
        <form id="hv-savings-contribution-form" className="hv-savings__form" onSubmit={saveContribution}>
          <p className="hv-muted">For {contributionGoal?.name}. This records a savings transfer, not an additional expense.</p>
          <Field label="Amount" placeholder="0.00" type="number" min="0.01" step="0.01" required value={contributionForm.amount} onChange={(event) => setContributionForm({ ...contributionForm, amount: event.target.value })} />
          <Field label="Date" type="date" required value={contributionForm.txn_date} onChange={(event) => setContributionForm({ ...contributionForm, txn_date: event.target.value })} />
          <Field label="Description (optional)" placeholder="e.g. Monthly deposit" maxLength={300} value={contributionForm.description} onChange={(event) => setContributionForm({ ...contributionForm, description: event.target.value })} />
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmGoal)}
        title={confirmGoal?.archived_at ? 'Restore savings goal?' : 'Archive savings goal?'}
        message={confirmGoal?.archived_at
          ? 'This goal will return to your active savings list. Its contribution history will remain unchanged.'
          : 'This goal will be hidden from your active list. Its contributions and history will be preserved.'}
        confirmLabel={confirmGoal?.archived_at ? 'Restore goal' : 'Archive goal'}
        loading={busy}
        onCancel={() => setConfirmGoal(null)}
        onConfirm={setArchived}
      />
    </>
  );
}
