import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Plus, Wallet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { api, subscribeDataChange, subscribeVisibilityRefresh } from '../../services/api';
import { formatMoney, currentMonth } from '../../utils/finance';
import { ListRow, ListRows } from '../ui/ListRow';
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
  const requestIdRef = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setError(null);
    try {
      const [summaryData, categoryData] = await Promise.all([
        api.get(`/finance/summary?month=${currentMonth()}`),
        api.get('/finance/categories'),
      ]);
      if (requestId !== requestIdRef.current) return;
      setSummary(summaryData);
      setCategories(categoryData.categories);
      setError(null);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!silent) setError(err);
    }
  }, []);

  useEffect(() => {
    load();
    const stopData = subscribeDataChange(
      ['/finance', '/users/me/preferences', '/users/me'],
      () => load({ silent: true })
    );
    const stopFocus = subscribeVisibilityRefresh(() => load({ silent: true }));
    return () => {
      stopData();
      stopFocus();
    };
  }, [load]);

  const save = async (data) => {
    setSaving(true);
    try {
      await api.post('/finance/transactions', data);
      toast.success('Transaction saved.');
      setFormOpen(false);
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

  const hasBudgetWarning = summary?.budgets?.some((b) => b.warning !== 'on_track');
  const hasOverspent = summary?.budgets?.some((b) => b.warning === 'overspent');

  return (
    <>
      <section className="hv-finance-ledger" aria-label="Financial overview">
        <div className="hv-finance-ledger__head">
          <h2>Financial overview</h2>
          <Button variant="secondary" size="sm" icon={Plus} onClick={() => setFormOpen(true)}>
            Quick add
          </Button>
        </div>

        {error ? (
          <EmptyState
            compact
            icon={Wallet}
            title="Couldn't load finance"
            text={error.message}
            action={<Button size="sm" onClick={() => load()}>Try again</Button>}
          />
        ) : !summary ? (
          <div className="hv-w-skeleton" aria-busy="true">
            <Skeleton height={72} />
            <Skeleton height={24} />
          </div>
        ) : (
          <>
            {summaryRows.map(({ currency, total, remaining }) => (
              <div className="hv-finance-ledger__currency" key={currency}>
                <div className="hv-finance-ledger__stat hv-finance-ledger__stat--income">
                  <span><ArrowUpRight size={13} aria-hidden /> Income</span>
                  <strong>{formatMoney(total?.income || '0', currency)}</strong>
                </div>
                <div className="hv-finance-ledger__stat hv-finance-ledger__stat--expense">
                  <span><ArrowDownLeft size={13} aria-hidden /> Expenses</span>
                  <strong>{formatMoney(total?.expenses || '0', currency)}</strong>
                </div>
                <div className="hv-finance-ledger__stat hv-finance-ledger__stat--net">
                  <span>Net cash flow</span>
                  <strong>{formatMoney(total?.net_cash_flow || '0', currency)}</strong>
                </div>
                {remaining && (
                  <div className="hv-finance-ledger__stat hv-finance-ledger__stat--net" style={{ borderTop: 0, paddingTop: 0 }}>
                    <span>Budget remaining</span>
                    <strong>{formatMoney(remaining.remaining, currency)}</strong>
                  </div>
                )}
              </div>
            ))}

            {summary.recent_transactions.length ? (
              <ListRows as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {summary.recent_transactions.slice(0, 3).map((transaction) => (
                  <ListRow
                    key={transaction.id}
                    as="li"
                    compact
                    control={
                      <span
                        className={`hv-w-dot ${transaction.type === 'expense' ? 'hv-w-dot--expense' : 'hv-w-dot--income'}`}
                        aria-hidden
                      />
                    }
                    title={transaction.description || transaction.category}
                    meta={
                      <span className={`hv-finance-ledger__amount is-${transaction.type}`}>
                        {transaction.type === 'expense' ? '−' : '+'}
                        {formatMoney(transaction.amount, transaction.currency)}
                      </span>
                    }
                  />
                ))}
              </ListRows>
            ) : (
              <p className="hv-w-meta">No transactions recorded this month yet.</p>
            )}

            <div className="hv-w-footer">
              <div>
                {hasBudgetWarning && (
                  <Badge tone="danger">
                    {hasOverspent ? 'Budget exceeded' : 'Budget nearly reached'}
                  </Badge>
                )}
              </div>
              <Link to="/finance" className="hv-w-link">
                View all finances <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </>
        )}
      </section>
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
