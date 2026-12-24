import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import AdvancedOptions from '../ui/AdvancedOptions';
import { CURRENCIES } from '../../config/navigation';
import { currentMonth } from '../../utils/finance';

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function transactionValues(transaction, currency, categories) {
  if (!transaction) {
    const category = categories.find((item) => item.type === 'expense')?.name || '';
    return {
      type: 'expense',
      amount: '',
      category,
      currency: currency || 'BDT',
      payment_method: '',
      description: '',
      notes: '',
      txn_date: todayIso(),
    };
  }
  return {
    type: transaction.type,
    amount: transaction.amount,
    category: transaction.category,
    currency: transaction.currency,
    payment_method: transaction.payment_method || '',
    description: transaction.description || '',
    notes: transaction.notes || '',
    txn_date: transaction.txn_date,
  };
}

function countTxnAdvanced(form, defaultCurrency) {
  let count = 0;
  if (form.txn_date && form.txn_date !== todayIso()) count += 1;
  if (form.currency && defaultCurrency && form.currency !== defaultCurrency) count += 1;
  if (form.payment_method.trim()) count += 1;
  if (form.notes.trim()) count += 1;
  return count;
}

export function FinanceTransactionModal({ open, onClose, transaction, categories, currency, onSave, saving }) {
  const formId = useId();
  const [form, setForm] = useState(() => transactionValues(null, currency, categories));
  const [errors, setErrors] = useState({});
  const typeCategories = categories.filter((item) => item.type === form.type);
  const currencyOptions = [...new Set([currency, transaction?.currency, ...CURRENCIES].filter(Boolean))].sort();

  useEffect(() => {
    if (open) {
      setForm(transactionValues(transaction, currency, categories));
      setErrors({});
    }
  }, [open, transaction, currency, categories]);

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

  const changeType = (type) => {
    const category = categories.find((item) => item.type === type)?.name || '';
    set({ type, category });
  };

  const submit = (event) => {
    event.preventDefault();
    const nextErrors = {};
    const num = Number(form.amount);
    if (!String(form.amount).trim() || !Number.isFinite(num) || num <= 0) {
      nextErrors.amount = 'Enter an amount greater than 0.';
    }
    if (!form.category) nextErrors.category = 'Choose a category.';
    if (!form.txn_date) nextErrors.txn_date = 'Choose a date.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    onSave({
      ...form,
      amount: String(form.amount).trim(),
      payment_method: form.payment_method.trim() || null,
      description: form.description.trim() || null,
      notes: form.notes.trim() || null,
    });
  };

  const advCount = countTxnAdvanced(form, currency || 'BDT');
  const advSummary = advCount > 0 ? `${advCount} set` : 'Date, currency, payment method, note';

  return (
    <Modal
      open={open}
      title={transaction ? 'Edit transaction' : 'Add transaction'}
      onClose={onClose}
      className="hv-finance-modal"
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-finance-transaction-${formId}`} loading={saving}>
            {transaction ? 'Save changes' : 'Save transaction'}
          </Button>
        </>
      }
    >
      <form id={`hv-finance-transaction-${formId}`} className="hv-finance-form" onSubmit={submit} noValidate>
        <div className="hv-form-grid">
          <Field label="Type" as="select" value={form.type} onChange={(event) => changeType(event.target.value)}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </Field>
          <Field
            label={`Amount (${form.currency})`}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={form.amount}
            onChange={(event) => set({ amount: event.target.value })}
            error={errors.amount}
            required
            maxLength={15}
          />
          <Field
            label="Category"
            as="select"
            value={form.category}
            onChange={(event) => set({ category: event.target.value })}
            error={errors.category}
            required
          >
            {typeCategories.map((item) => <option key={`${item.type}-${item.name}`} value={item.name}>{item.name}</option>)}
          </Field>
          <Field
            label="Description"
            placeholder={form.type === 'income' ? 'e.g. Monthly salary' : 'e.g. Groceries, Lunch'}
            value={form.description}
            onChange={(event) => set({ description: event.target.value })}
            maxLength={300}
          />
        </div>
        <AdvancedOptions defaultOpen={Boolean((transaction && advCount > 0) || errors.txn_date)} summary={advSummary}>
          <div className="hv-form-grid">
            <Field label="Date" type="date" value={form.txn_date} onChange={(event) => set({ txn_date: event.target.value })} error={errors.txn_date} required />
            <Field label="Currency" as="select" value={form.currency} onChange={(event) => set({ currency: event.target.value })}>
              {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
            </Field>
            <Field
              className="full"
              label="Payment method"
              placeholder="e.g. Cash, Card, Bank transfer"
              value={form.payment_method}
              onChange={(event) => set({ payment_method: event.target.value })}
              maxLength={40}
            />
            <Field
              className="full"
              label="Private note"
              as="textarea"
              placeholder="Optional receipt details or memo"
              value={form.notes}
              onChange={(event) => set({ notes: event.target.value })}
              maxLength={10000}
              rows={2}
            />
          </div>
        </AdvancedOptions>
      </form>
    </Modal>
  );
}

export function FinanceBudgetModal({ open, onClose, budget, categories, currency, month, onSave, saving }) {
  const formId = useId();
  const [form, setForm] = useState({ category: '*', month: currentMonth(), amount: '', currency: 'BDT' });
  const [error, setError] = useState('');
  const currencyOptions = [...new Set([currency, budget?.currency, ...CURRENCIES].filter(Boolean))].sort();

  useEffect(() => {
    if (!open) return;
    setError('');
    setForm(budget
      ? { category: budget.category, month: budget.month, amount: budget.amount, currency: budget.currency }
      : {
          category: '*',
          month: month || currentMonth(),
          amount: '',
          currency: currency || 'BDT',
        });
  }, [open, budget, currency, month]);

  const submit = (event) => {
    event.preventDefault();
    const num = Number(form.amount);
    if (!String(form.amount).trim() || !Number.isFinite(num) || num <= 0) {
      setError('Enter a budget limit greater than 0.');
      return;
    }
    setError('');
    onSave({ ...form, amount: String(form.amount).trim() });
  };

  return (
    <Modal
      open={open}
      title={budget ? 'Edit budget' : 'Create budget'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" form={`hv-finance-budget-${formId}`} loading={saving}>
            {budget ? 'Save changes' : 'Create budget'}
          </Button>
        </>
      }
    >
      <form id={`hv-finance-budget-${formId}`} className="hv-finance-form" onSubmit={submit} noValidate>
        <Field label="Budget type" as="select" value={form.category} onChange={(event) => setForm((value) => ({ ...value, category: event.target.value }))}>
          <option value="*">Overall monthly budget</option>
          {categories.filter((item) => item.type === 'expense').map((item) => (
            <option key={item.name} value={item.name}>{item.name}</option>
          ))}
        </Field>
        <div className="hv-form-grid">
          <Field label="Month" type="month" value={form.month} onChange={(event) => setForm((value) => ({ ...value, month: event.target.value }))} required />
          <Field
            label={`Limit (${form.currency})`}
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={form.amount}
            onChange={(event) => {
              setForm((value) => ({ ...value, amount: event.target.value }));
              if (error) setError('');
            }}
            error={error}
            required
            maxLength={15}
          />
          <Field label="Currency" as="select" value={form.currency} onChange={(event) => setForm((value) => ({ ...value, currency: event.target.value }))}>
            {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
          </Field>
        </div>
      </form>
    </Modal>
  );
}
