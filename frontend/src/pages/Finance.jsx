import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { CURRENCIES } from '../config/navigation';
import { currentMonth, formatMoney, monthEnd, monthStartOffset } from '../utils/finance';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import Field from '../components/ui/Field';
import Skeleton from '../components/ui/Skeleton';
import { ConfirmDialog } from '../components/ui/Modal';
import { FinanceBudgetModal, FinanceTransactionModal } from '../components/finance/FinanceModals';
import SavingsGoals from '../components/finance/SavingsGoals';
import './Finance.css';

const dateToday = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function currencyRows(summary) {
  const codes = new Set([
    ...(summary?.totals || []).map((item) => item.currency),
    ...(summary?.budget_remaining || []).map((item) => item.currency),
  ]);
  if (!codes.size) codes.add(summary?.preferred_currency || 'BDT');
  return [...codes].sort().map((currency) => ({
    currency,
    totals: summary?.totals?.find((item) => item.currency === currency),
    budgetRemaining: summary?.budget_remaining?.find((item) => item.currency === currency),
  }));
}

function TransactionRow({ transaction, onEdit, onDelete }) {
  const income = transaction.type === 'income';
  return (
    <article className="hv-finance-transaction">
      <span className={`hv-finance-transaction__icon ${income ? 'is-income' : 'is-expense'}`} aria-hidden>
        {income ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
      </span>
      <div className="hv-finance-transaction__description">
        <strong>{transaction.description || transaction.category}</strong>
        <span>{transaction.category}{transaction.payment_method ? ` · ${transaction.payment_method}` : ''}</span>
      </div>
      <time dateTime={transaction.txn_date}>{transaction.txn_date}</time>
      <strong className={`hv-finance-transaction__amount ${income ? 'is-income' : 'is-expense'}`}>
        {income ? '+' : '−'}{formatMoney(transaction.amount, transaction.currency)}
      </strong>
      <div className="hv-finance-transaction__actions">
        <Button variant="ghost" size="sm" iconOnly onClick={() => onEdit(transaction)} aria-label={`Edit ${transaction.description || transaction.category}`}>
          <Pencil size={15} aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" iconOnly onClick={() => onDelete(transaction)} aria-label={`Delete ${transaction.description || transaction.category}`}>
          <Trash2 size={15} aria-hidden />
        </Button>
      </div>
    </article>
  );
}

function BudgetCard({ budget, warningPercent, onEdit, onDelete }) {
  const percent = Number(budget.usage_percent) || 0;
  const tone = budget.warning === 'overspent' ? 'danger' : budget.warning === 'approaching' ? 'primary' : undefined;
  const label = budget.category === '*' ? 'Overall budget' : budget.category;
  return (
    <article className="hv-finance-budget">
      <div className="hv-finance-budget__head">
        <div>
          <strong>{label}</strong>
          <span>{budget.month} · {budget.currency}</span>
        </div>
        <Badge tone={tone}>
          {budget.warning === 'overspent' ? 'Over budget' : budget.warning === 'approaching' ? 'Approaching limit' : 'On track'}
        </Badge>
      </div>
      <div className="hv-finance-budget__figures">
        <span>Spent <strong>{formatMoney(budget.spent, budget.currency)}</strong></span>
        <span>Limit <strong>{formatMoney(budget.amount, budget.currency)}</strong></span>
      </div>
      <div className={`hv-finance-budget__progress ${budget.warning === 'overspent' ? 'is-over' : ''}`} role="progressbar" aria-label={`${label} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)}>
        <span style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      <div className="hv-finance-budget__foot">
        <span>{percent.toFixed(1)}% used · {formatMoney(budget.remaining, budget.currency)} remaining</span>
        <span className="hv-finance-budget__actions">
          <Button variant="ghost" size="sm" iconOnly onClick={() => onEdit(budget)} aria-label={`Edit ${label}`}>
            <Pencil size={15} aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" iconOnly onClick={() => onDelete(budget)} aria-label={`Delete ${label}`}>
            <Trash2 size={15} aria-hidden />
          </Button>
        </span>
      </div>
      {budget.warning !== 'on_track' && (
        <p className={budget.warning === 'overspent' ? 'hv-finance-alert is-over' : 'hv-finance-alert'}>
          {budget.warning === 'overspent' ? 'This budget has been exceeded.' : `Spending has reached the configured ${warningPercent}% warning level.`}
        </p>
      )}
    </article>
  );
}

function CategoryManager({ categories, onChanged }) {
  const toast = useToast();
  const [type, setType] = useState('expense');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(null);

  const add = async (event) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.post('/finance/categories', { type, name: name.trim() });
      setName('');
      toast.success('Category added.');
      await onChanged();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const rename = async (event) => {
    event.preventDefault();
    if (!editing || !editName.trim()) return;
    setBusy(true);
    try {
      await api.patch(`/finance/categories/${editing.id}`, { name: editName.trim() });
      setEditing(null);
      toast.success('Category renamed.');
      await onChanged();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.delete(`/finance/categories/${deleting.id}`);
      toast.success('Category deleted.');
      setDeleting(null);
      await onChanged();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card>
        <CardHeader><h2>Categories</h2></CardHeader>
        <CardBody>
          <form className="hv-finance-category-form" onSubmit={add}>
            <Field label="Type" as="select" value={type} onChange={(event) => setType(event.target.value)}>
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </Field>
            <Field label="New category" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required />
            <Button type="submit" variant="primary" icon={Plus} loading={busy}>Add</Button>
          </form>
          <div className="hv-finance-category-groups">
            {['expense', 'income'].map((categoryType) => (
              <section key={categoryType}>
                <h3>{categoryType === 'expense' ? 'Expense categories' : 'Income categories'}</h3>
                <ul className="hv-finance-category-list">
                  {categories.filter((category) => category.type === categoryType).map((category) => (
                    <li key={`${category.type}-${category.name}`}>
                      {editing?.id === category.id ? (
                        <form className="hv-finance-category-edit" onSubmit={rename}>
                          <label className="hv-sr-only" htmlFor={`category-edit-${category.id}`}>Category name</label>
                          <input id={`category-edit-${category.id}`} className="hv-input" value={editName} onChange={(event) => setEditName(event.target.value)} maxLength={60} required />
                          <Button type="submit" size="sm" variant="primary" loading={busy}>Save</Button>
                          <Button size="sm" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
                        </form>
                      ) : (
                        <>
                          <span>{category.name}{category.is_default && <small>Default</small>}</span>
                          {!category.is_default && (
                            <span className="hv-finance-category-actions">
                              <Button variant="ghost" size="sm" iconOnly onClick={() => { setEditing(category); setEditName(category.name); }} aria-label={`Rename ${category.name}`}>
                                <Pencil size={14} aria-hidden />
                              </Button>
                              <Button variant="ghost" size="sm" iconOnly onClick={() => setDeleting(category)} aria-label={`Delete ${category.name}`}>
                                <Trash2 size={14} aria-hidden />
                              </Button>
                            </span>
                          )}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <p className="hv-muted hv-finance-category-note">Renaming updates linked transactions and budgets. Categories in use cannot be deleted.</p>
        </CardBody>
      </Card>
      <ConfirmDialog
        open={!!deleting}
        title="Delete category?"
        message={deleting ? `Delete “${deleting.name}”? Categories linked to transactions or budgets are protected.` : ''}
        confirmLabel="Delete category"
        danger
        loading={busy}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}

export default function Finance() {
  const { profile } = useAuth();
  const toast = useToast();
  const [month, setMonth] = useState(currentMonth());
  const [summary, setSummary] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [categories, setCategories] = useState([]);
  const [transactions, setTransactions] = useState(null);
  const [summaryError, setSummaryError] = useState(null);
  const [transactionError, setTransactionError] = useState(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState('');
  const [from, setFrom] = useState(`${currentMonth()}-01`);
  const [to, setTo] = useState(monthEnd(currentMonth()));
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [transactionModal, setTransactionModal] = useState(false);
  const [editingBudget, setEditingBudget] = useState(null);
  const [budgetModal, setBudgetModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [chartCurrency, setChartCurrency] = useState(profile.preferences.currency || 'BDT');

  const loadSummary = useCallback(async () => {
    setSummaryError(null);
    try {
      const monthEndDate = monthEnd(month);
      const [summaryData, categoryData, analyticsData] = await Promise.all([
        api.get(`/finance/summary?month=${month}`),
        api.get('/finance/categories'),
        api.get(`/finance/analytics?from=${monthStartOffset(month, -11)}&to=${monthEndDate}`),
      ]);
      setSummary(summaryData);
      setCategories(categoryData.categories);
      setAnalytics(analyticsData);
      setChartCurrency((current) => current || categoryData.preferred_currency);
    } catch (error) {
      setSummaryError(error);
    }
  }, [month]);

  const loadTransactions = useCallback(async () => {
    setTransactionError(null);
    const params = new URLSearchParams();
    params.set('from', from);
    params.set('to', to);
    if (search.trim()) params.set('q', search.trim());
    if (typeFilter) params.set('type', typeFilter);
    if (categoryFilter) params.set('category', categoryFilter);
    if (currencyFilter) params.set('currency', currencyFilter);
    try {
      const result = await api.get(`/finance/transactions?${params}`);
      setTransactions(result.transactions);
    } catch (error) {
      setTransactionError(error);
    }
  }, [from, to, search, typeFilter, categoryFilter, currencyFilter]);

  useEffect(() => { loadSummary(); }, [loadSummary, refreshKey]);
  useEffect(() => { loadTransactions(); }, [loadTransactions, refreshKey]);

  const transactionCategories = useMemo(
    () => categories.filter((category) => !typeFilter || category.type === typeFilter),
    [categories, typeFilter]
  );

  const refresh = async () => {
    setRefreshKey((value) => value + 1);
  };

  const saveTransaction = async (data) => {
    setSaving(true);
    try {
      if (editingTransaction) {
        await api.patch(`/finance/transactions/${editingTransaction.id}`, data);
        toast.success('Transaction updated.');
      } else {
        await api.post('/finance/transactions', data);
        toast.success('Transaction saved.');
      }
      setTransactionModal(false);
      setEditingTransaction(null);
      await refresh();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const saveBudget = async (data) => {
    setSaving(true);
    try {
      if (editingBudget) {
        await api.patch(`/finance/budgets/${editingBudget.id}`, data);
        toast.success('Budget updated.');
      } else {
        await api.post('/finance/budgets', data);
        toast.success('Budget created.');
      }
      setBudgetModal(false);
      setEditingBudget(null);
      setMonth(data.month);
      await refresh();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const deleteRecord = async () => {
    if (!deleting) return;
    setSaving(true);
    try {
      const path = deleting.kind === 'budget'
        ? `/finance/budgets/${deleting.record.id}`
        : `/finance/transactions/${deleting.record.id}`;
      await api.delete(path);
      toast.success(deleting.kind === 'budget' ? 'Budget deleted.' : 'Transaction deleted.');
      setDeleting(null);
      await refresh();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const totalsRows = currencyRows(summary);
  const currencyOptions = [...new Set([
    ...CURRENCIES,
    summary?.preferred_currency,
    ...(summary?.totals || []).map((item) => item.currency),
    ...(summary?.budget_remaining || []).map((item) => item.currency),
    ...(transactions || []).map((item) => item.currency),
  ].filter(Boolean))].sort();
  const monthlyRows = new Map(
    (analytics?.monthly || [])
      .filter((row) => row.currency === chartCurrency)
      .map((row) => [row.month, row])
  );
  const monthlySeries = Array.from({ length: 12 }, (_, index) => {
    const monthValue = monthStartOffset(month, index - 11).slice(0, 7);
    return monthlyRows.get(monthValue) || {
      month: monthValue,
      currency: chartCurrency,
      income: '0.00',
      expenses: '0.00',
      income_percent: 0,
      expense_percent: 0,
    };
  });
  const categorySeries = (analytics?.expense_categories || []).filter((row) => row.currency === chartCurrency);

  return (
    <>
      <div className="hv-page-head">
        <div>
          <h1>Personal finance</h1>
          <p>Understand your income, spending, and monthly budgets. No account balances or currency conversion are assumed.</p>
        </div>
        <div className="hv-finance-page-actions">
          <Button variant="secondary" icon={Plus} onClick={() => { setEditingTransaction(null); setTransactionModal(true); }}>Add transaction</Button>
          <Button variant="primary" icon={Plus} onClick={() => { setEditingBudget(null); setBudgetModal(true); }}>Create budget</Button>
        </div>
      </div>

      <div className="hv-finance-period">
        <Field label="Overview month" type="month" value={month} onChange={(event) => { setMonth(event.target.value); setFrom(`${event.target.value}-01`); setTo(monthEnd(event.target.value)); }} />
        {summary && <span>Amounts stay separated by currency; no exchange rates are applied.</span>}
      </div>

      {summaryError ? (
        <Card><EmptyState icon={AlertTriangle} title="Couldn't load your financial overview" text={summaryError.message} action={<Button variant="primary" onClick={loadSummary}>Try again</Button>} /></Card>
      ) : !summary ? (
        <div className="hv-finance-summary" aria-busy="true">{[0, 1, 2, 3].map((item) => <Card key={item}><CardBody><Skeleton height={86} /></CardBody></Card>)}</div>
      ) : (
        <div className="hv-finance-summary">
          {totalsRows.map(({ currency, totals, budgetRemaining }) => (
            <Card key={currency} className="hv-finance-summary-card">
              <CardBody>
                <div className="hv-finance-summary-card__head"><strong>{currency}</strong><Wallet size={16} aria-hidden /></div>
                <div className="hv-finance-summary-card__values">
                  <span>Income <strong>{formatMoney(totals?.income || '0', currency)}</strong></span>
                  <span>Expenses <strong>{formatMoney(totals?.expenses || '0', currency)}</strong></span>
                  <span>Net cash flow <strong>{formatMoney(totals?.net_cash_flow || '0', currency)}</strong></span>
                  <span>Budget remaining <strong>{budgetRemaining ? formatMoney(budgetRemaining.remaining, currency) : 'Not set'}</strong></span>
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}

      <div className="hv-finance-layout">
        <section className="hv-finance-primary">
          <Card>
            <CardHeader>
              <h2>Monthly overview</h2>
              <Field label="Chart currency" as="select" value={chartCurrency} onChange={(event) => setChartCurrency(event.target.value)}>
                {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
              </Field>
            </CardHeader>
            <CardBody>
              {monthlySeries.length ? (
                <div className="hv-finance-chart" role="list" aria-label={`Monthly income and expenses in ${chartCurrency}`}>
                  {monthlySeries.map((row) => (
                    <div className="hv-finance-chart__month" key={`${row.month}-${row.currency}`} role="listitem">
                      <div className="hv-finance-chart__bars">
                        <span className="is-income" style={{ height: `${row.income_percent}%` }} title={`Income ${formatMoney(row.income, row.currency)}`} />
                        <span className="is-expense" style={{ height: `${row.expense_percent}%` }} title={`Expenses ${formatMoney(row.expenses, row.currency)}`} />
                      </div>
                      <time dateTime={row.month}>{row.month.slice(5)}/{row.month.slice(2, 4)}</time>
                    </div>
                  ))}
                  <div className="hv-finance-chart__legend"><span><i className="is-income" /> Income</span><span><i className="is-expense" /> Expenses</span></div>
                </div>
              ) : (
                <p className="hv-finance-empty">No income or expenses in this month and currency yet.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader><h2>Spending by category</h2></CardHeader>
            <CardBody>
              {categorySeries.length ? (
                <div className="hv-finance-category-chart">
                  {categorySeries.map((item) => (
                    <div className="hv-finance-category-chart__item" key={item.category}>
                      <div><span>{item.category}</span><strong>{formatMoney(item.amount, item.currency)}</strong></div>
                      <div className="hv-finance-category-chart__track" role="progressbar" aria-label={`${item.category} spending share`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(item.share_percent)}>
                        <span style={{ width: `${item.share_percent}%` }} />
                      </div>
                      <small>{Number(item.share_percent).toFixed(1)}% of spending</small>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="hv-finance-empty">Expense categories will appear when you record spending in {chartCurrency}.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <div><h2>Transactions</h2><p className="hv-muted">Income and expenses are shown separately by currency.</p></div>
              <Button variant="primary" size="sm" icon={Plus} onClick={() => { setEditingTransaction(null); setTransactionModal(true); }}>Add</Button>
            </CardHeader>
            <CardBody>
              <div className="hv-finance-filters">
                <Field label="Search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Description, notes or category" />
                <Field label="From" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
                <Field label="To" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
                <Field label="Type" as="select" value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setCategoryFilter(''); }}>
                  <option value="">All types</option><option value="income">Income</option><option value="expense">Expense</option>
                </Field>
                <Field label="Category" as="select" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                  <option value="">All categories</option>
                  {transactionCategories.map((item) => <option key={`${item.type}-${item.name}`} value={item.name}>{item.name}</option>)}
                </Field>
                <Field label="Currency" as="select" value={currencyFilter} onChange={(event) => setCurrencyFilter(event.target.value)}>
                  <option value="">All currencies</option>{currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
                </Field>
              </div>
              {transactionError ? (
                <EmptyState icon={AlertTriangle} title="Couldn't load transactions" text={transactionError.message} action={<Button onClick={loadTransactions}>Try again</Button>} />
              ) : !transactions ? (
                <div aria-busy="true"><Skeleton height={180} /></div>
              ) : transactions.length ? (
                <div className="hv-finance-transactions">
                  {transactions.map((transaction) => (
                    <TransactionRow
                      key={transaction.id}
                      transaction={transaction}
                      onEdit={(item) => { setEditingTransaction(item); setTransactionModal(true); }}
                      onDelete={(item) => setDeleting({ kind: 'transaction', record: item })}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState icon={search || typeFilter || categoryFilter || currencyFilter ? Search : Wallet} title="No transactions found" text={search || typeFilter || categoryFilter || currencyFilter ? 'Try adjusting your filters.' : 'Add your first income or expense to get started.'} />
              )}
            </CardBody>
          </Card>
        </section>

        <aside className="hv-finance-secondary">
          <SavingsGoals />
          <Card>
            <CardHeader>
              <div><h2>Budgets</h2><p className="hv-muted">{month}</p></div>
              <Button variant="ghost" size="sm" icon={Plus} onClick={() => { setEditingBudget(null); setBudgetModal(true); }}>Add</Button>
            </CardHeader>
            <CardBody>
              {summary?.budgets?.length ? (
                <div className="hv-finance-budgets">
                  {summary.budgets.map((budget) => (
                    <BudgetCard
                      key={budget.id}
                      budget={budget}
                      warningPercent={summary.warning_percent}
                      onEdit={(item) => { setEditingBudget(item); setBudgetModal(true); }}
                      onDelete={(item) => setDeleting({ kind: 'budget', record: item })}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState icon={Wallet} title="No budgets for this month" text="Set an overall limit or plan spending by category." action={<Button variant="primary" size="sm" onClick={() => { setEditingBudget(null); setBudgetModal(true); }}>Create a budget</Button>} />
              )}
            </CardBody>
          </Card>
          <CategoryManager categories={categories} onChanged={refresh} />
        </aside>
      </div>

      <FinanceTransactionModal
        open={transactionModal}
        onClose={() => setTransactionModal(false)}
        transaction={editingTransaction}
        categories={categories}
        currency={summary?.preferred_currency || profile.preferences.currency || 'BDT'}
        onSave={saveTransaction}
        saving={saving}
      />
      <FinanceBudgetModal
        open={budgetModal}
        onClose={() => setBudgetModal(false)}
        budget={editingBudget}
        categories={categories}
        currency={summary?.preferred_currency || profile.preferences.currency || 'BDT'}
        month={month}
        onSave={saveBudget}
        saving={saving}
      />
      <ConfirmDialog
        open={!!deleting}
        title={deleting?.kind === 'budget' ? 'Delete budget?' : 'Delete transaction?'}
        message={deleting?.kind === 'budget'
          ? 'This budget will be removed. Existing transactions will not be changed.'
          : `Delete “${deleting?.record.description || deleting?.record.category}”? This transaction will be permanently removed.`}
        confirmLabel={deleting?.kind === 'budget' ? 'Delete budget' : 'Delete transaction'}
        danger
        loading={saving}
        onConfirm={deleteRecord}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
