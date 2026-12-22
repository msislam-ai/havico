import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Plus, Wallet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';
import { formatMoney, currentMonth } from '../../utils/finance';
import { Card, CardBody, CardHeader } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import Badge from '../ui/Badge';
import { FinanceTransactionModal } from './FinanceModals';

export default function FinanceWidget() {
  const { profile } = useAuth();
  const toast = useToast();
  const [summary, setSummary] = useState(null);
  const [categories, setCategories] = useState([]);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [summaryData, categoryData] = await Promise.all([
        api.get(`/finance/summary?month=${currentMonth()}`),
        api.get('/finance/categories'),
      ]);
      setSummary(summaryData);
      setCategories(categoryData.categories);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async (data) => {
    setSaving(true);
    try {
      await api.post('/finance/transactions', data);
      toast.success('Transaction saved.');
      setFormOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const currencies = new Set([
    ...(summary?.totals || []).map((item) => item.currency),
    ...(summary?.budget_remaining || []).map((item) => item.currency),
  ]);
  if (!currencies.size) currencies.add(summary?.preferred_currency || profile.preferences.currency || 'BDT');
  const summaryRows = [...currencies].sort().map((currency) => {
    const total = summary?.totals?.find((item) => item.currency === currency);
    const remaining = summary?.budget_remaining?.find((item) => item.currency === currency);
    return { currency, total, remaining };
  });

  return (
    <>
      <Card className="hv-widget hv-finance-widget">
        <CardHeader>
          <h3 className="hv-widget__title">Financial overview</h3>
          <Button variant="ghost" size="sm" icon={Plus} onClick={() => setFormOpen(true)}>Quick add</Button>
        </CardHeader>
        <CardBody>
          {error ? (
            <EmptyState icon={Wallet} title="Couldn't load finance" text={error.message} action={<Button size="sm" onClick={load}>Try again</Button>} />
          ) : !summary ? (
            <div aria-busy="true"><Skeleton height={92} /></div>
          ) : (
            <>
              {summaryRows.map(({ currency, total, remaining }) => (
                <div className="hv-finance-widget__currency" key={currency}>
                  <div className="hv-finance-widget__totals">
                    <span><ArrowUpRight size={14} aria-hidden /> Income <strong>{formatMoney(total?.income || '0', currency)}</strong></span>
                    <span><ArrowDownLeft size={14} aria-hidden /> Expenses <strong>{formatMoney(total?.expenses || '0', currency)}</strong></span>
                  </div>
                  <div className="hv-finance-widget__net">
                    <span>Net cash flow</span>
                    <strong>{formatMoney(total?.net_cash_flow || '0', currency)}</strong>
                  </div>
                  {remaining && (
                    <div className="hv-finance-widget__budget">
                      <span>Budget remaining</span>
                      <strong>{formatMoney(remaining.remaining, currency)}</strong>
                    </div>
                  )}
                </div>
              ))}
              {summary.recent_transactions.length ? (
                <ul className="hv-finance-widget__list">
                  {summary.recent_transactions.slice(0, 3).map((transaction) => (
                    <li key={transaction.id}>
                      <span className={`hv-finance-dot is-${transaction.type}`} aria-hidden />
                      <span>{transaction.description || transaction.category}</span>
                      <strong>{transaction.type === 'expense' ? '−' : '+'}{formatMoney(transaction.amount, transaction.currency)}</strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hv-finance-widget__empty">No transactions yet.</p>
              )}
              {summary.budgets.some((budget) => budget.warning !== 'on_track') && (
                <Badge tone="danger">
                  {summary.budgets.some((budget) => budget.warning === 'overspent') ? 'Budget exceeded' : 'Budget nearly reached'}
                </Badge>
              )}
              <div className="hv-finance-widget__footer">
                <Link to="/finance">View all finances <span aria-hidden>→</span></Link>
              </div>
            </>
          )}
        </CardBody>
      </Card>
      <FinanceTransactionModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        categories={categories}
        currency={summary?.preferred_currency || profile.preferences.currency || 'BDT'}
        onSave={save}
        saving={saving}
      />
    </>
  );
}
