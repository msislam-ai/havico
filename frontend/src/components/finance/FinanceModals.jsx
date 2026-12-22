import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Field from '../ui/Field';
import Modal from '../ui/Modal';
import { CURRENCIES } from '../../config/navigation';
import { currentMonth } from '../../utils/finance';

const EMPTY_TRANSACTION = {
  type: 'expense',
  amount: '',
  category: '',
  currency: 'BDT',
  payment_method: '',
  description: '',
  notes: '',
  txn_date: (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })(),
};

function transactionValues(transaction, currency, categories) {
  if (!transaction) {
    const category = categories.find((item) => item.type === 'expense')?.name || '';
    return { ...EMPTY_TRANSACTION, currency: currency || 'BDT', category };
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

export function FinanceTransactionModal({ open, onClose, transaction, categories, currency, onSave, saving }) {
  const formId = useId();
  const [form, setForm] = useState(EMPTY_TRANSACTION);
  const typeCategories = categories.filter((item) => item.type === form.type);
  const currencyOptions = [...new Set([currency, transaction?.currency, ...CURRENCIES].filter(Boolean))].sort();

  useEffect(() => {
    if (open) setForm(transactionValues(transaction, currency, categories));
  }, [open, transaction, currency, categories]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const changeType = (type) => {
    const category = categories.find((item) => item.type === type)?.name || '';
    set({ type, category });
  };
  const submit = (event) => {
    event.preventDefault();
    onSave({
      ...form,
      payment_method: form.payment_method.trim() || null,
      description: form.description.trim() || null,
      notes: form.notes.trim() || null,
    });
  };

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
      <form id={`hv-finance-transaction-${formId}`} className="hv-finance-form" onSubmit={submit}>
        <div className="hv-form-grid">
          <Field label="Type" as="select" value={form.type} onChange={(event) => changeType(event.target.value)}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </Field>
          <Field
            label="Amount"
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={form.amount}
            onChange={(event) => set({ amount: event.target.value })}
            required
            maxLength={15}
          />
          <Field label="Category" as="select" value={form.category} onChange={(event) => set({ category: event.target.value })} required>
            {typeCategories.map((item) => <option key={`${item.type}-${item.name}`} value={item.name}>{item.name}</option>)}
          </Field>
          <Field label="Currency" as="select" value={form.currency} onChange={(event) => set({ currency: event.target.value })}>
            {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
          </Field>
          <Field label="Date" type="date" value={form.txn_date} onChange={(event) => set({ txn_date: event.target.value })} required />
          <Field label="Payment method (optional)" value={form.payment_method} onChange={(event) => set({ payment_method: event.target.value })} maxLength={40} />
          <Field className="full" label="Description" value={form.description} onChange={(event) => set({ description: event.target.value })} maxLength={300} />
          <Field className="full" label="Private note (optional)" as="textarea" value={form.notes} onChange={(event) => set({ notes: event.target.value })} maxLength={10000} rows={3} />
        </div>
      </form>
    </Modal>
  );
}

export function FinanceBudgetModal({ open, onClose, budget, categories, currency, month, onSave, saving }) {
  const formId = useId();
  const [form, setForm] = useState({ category: '*', month: currentMonth(), amount: '', currency: 'BDT' });
  const currencyOptions = [...new Set([currency, budget?.currency, ...CURRENCIES].filter(Boolean))].sort();

  useEffect(() => {
    if (!open) return;
    setForm(budget
      ? { category: budget.category, month: budget.month, amount: budget.amount, currency: budget.currency }
      : {
          category: '*',
          month: month || currentMonth(),
          amount: '',
          currency: currency || 'BDT',
        });
  }, [open, budget, currency, month]);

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
      <form
        id={`hv-finance-budget-${formId}`}
        className="hv-finance-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(form);
        }}
      >
        <Field label="Budget type" as="select" value={form.category} onChange={(event) => setForm((value) => ({ ...value, category: event.target.value }))}>
          <option value="*">Overall monthly budget</option>
          {categories.filter((item) => item.type === 'expense').map((item) => (
            <option key={item.name} value={item.name}>{item.name}</option>
          ))}
        </Field>
        <div className="hv-form-grid">
          <Field label="Month" type="month" value={form.month} onChange={(event) => setForm((value) => ({ ...value, month: event.target.value }))} required />
          <Field label="Amount" type="text" inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(event) => setForm((value) => ({ ...value, amount: event.target.value }))} required maxLength={15} />
          <Field label="Currency" as="select" value={form.currency} onChange={(event) => setForm((value) => ({ ...value, currency: event.target.value }))}>
            {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
          </Field>
        </div>
      </form>
    </Modal>
  );
}
