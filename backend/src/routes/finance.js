import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, conflict, notFound } from '../utils/errors.js';

const router = Router();
router.use(requireAuth);

export const BUDGET_WARNING_PERCENT = 80;
const DEFAULT_CATEGORIES = {
  income: ['Salary', 'Freelance', 'Business', 'Investments', 'Gifts', 'Other income'],
  expense: [
    'Food & Dining',
    'Transport',
    'Housing',
    'Utilities',
    'Healthcare',
    'Education',
    'Shopping',
    'Entertainment',
    'Personal care',
    'Travel',
    'Other',
  ],
};

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');

export const amountSchema = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/, 'Enter an amount with up to 12 whole digits and 2 decimals')
  .refine((value) => /[1-9]/.test(value), 'Amount must be greater than zero');

const currencySchema = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code');
const optionalText = (max) => z.string().trim().max(max).nullable().or(z.literal('').transform(() => null));
const transactionFields = {
  type: z.enum(['income', 'expense']),
  amount: amountSchema,
  category: z.string().trim().min(1).max(60),
  currency: currencySchema,
  payment_method: optionalText(40),
  description: optionalText(300),
  notes: optionalText(10000),
  txn_date: dateSchema,
};

const createTransactionSchema = z
  .object({
    ...transactionFields,
    currency: currencySchema.optional(),
    payment_method: transactionFields.payment_method.optional(),
    description: transactionFields.description.optional(),
    notes: transactionFields.notes.optional(),
  })
  .strict();

const updateTransactionSchema = z
  .object(transactionFields)
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

const categorySchema = z.object({
  type: z.enum(['income', 'expense']),
  name: z.string().trim().min(1).max(60).refine((value) => value !== '*', 'The * category is reserved for overall budgets'),
}).strict();

const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(60).refine((value) => value !== '*', 'The * category is reserved for overall budgets'),
}).strict();
const budgetFields = {
  category: z.string().trim().min(1).max(60),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  amount: amountSchema,
  currency: currencySchema,
};
const createBudgetSchema = z.object({ ...budgetFields, currency: currencySchema.optional() }).strict();
const updateBudgetSchema = z
  .object(budgetFields)
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const transactionQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  q: z.string().trim().max(200).optional(),
  type: z.enum(['income', 'expense']).optional(),
  category: z.string().trim().max(60).optional(),
  currency: currencySchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict().refine((data) => !data.from || !data.to || data.from <= data.to, 'Start date must be on or before end date');

function monthRange(month) {
  const [year, value] = month.split('-').map(Number);
  const start = `${month}-01`;
  const next = new Date(Date.UTC(year, value, 1)).toISOString().slice(0, 10);
  return [start, next];
}

function isBuiltInCategory(type, name) {
  return DEFAULT_CATEGORIES[type]?.some((item) => item.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? false;
}

async function getPreferredCurrency(userId) {
  const [row] = await query('SELECT currency FROM user_preferences WHERE user_id = ? LIMIT 1', [userId]);
  return row?.currency || 'BDT';
}

async function assertCategory(userId, type, name, executor = pool) {
  if (isBuiltInCategory(type, name)) return;
  const [rows] = await executor.execute(
    'SELECT id FROM finance_categories WHERE user_id = ? AND type = ? AND name = ? LIMIT 1',
    [userId, type, name]
  );
  if (!rows[0]) throw conflict(`Choose a valid ${type} category`);
}

export async function loadOwnedTransaction(userId, transactionId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT id, type, CAST(amount AS CHAR) AS amount, category, CAST(currency AS CHAR) AS currency,
            payment_method, description, notes, txn_date, created_at, updated_at
     FROM transactions WHERE id = ? AND user_id = ? AND savings_goal_id IS NULL LIMIT 1`,
    [transactionId, userId]
  );
  if (!rows[0]) throw notFound('Transaction not found');
  return rows[0];
}

async function loadOwnedBudget(userId, budgetId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT id, category, month, CAST(amount AS CHAR) AS amount, CAST(currency AS CHAR) AS currency,
            created_at, updated_at
     FROM budgets WHERE id = ? AND user_id = ? LIMIT 1`,
    [budgetId, userId]
  );
  if (!rows[0]) throw notFound('Budget not found');
  return rows[0];
}

async function budgetRows(userId, month) {
  const [start, end] = monthRange(month);
  return query(
    `SELECT b.id, b.category, b.month, CAST(b.amount AS CHAR) AS amount, CAST(b.currency AS CHAR) AS currency,
            CAST(COALESCE(SUM(t.amount), 0) AS CHAR) AS spent,
            CAST(b.amount - COALESCE(SUM(t.amount), 0) AS CHAR) AS remaining,
            ROUND(COALESCE(SUM(t.amount), 0) * 100 / b.amount, 1) AS usage_percent,
            CASE
              WHEN COALESCE(SUM(t.amount), 0) >= b.amount THEN 'overspent'
              WHEN COALESCE(SUM(t.amount), 0) * 100 >= b.amount * ? THEN 'approaching'
              ELSE 'on_track'
            END AS warning
     FROM budgets b
     LEFT JOIN transactions t
       ON t.user_id = b.user_id AND t.type = 'expense' AND t.currency = b.currency
      AND t.txn_date >= ? AND t.txn_date < ?
      AND t.savings_goal_id IS NULL
      AND (b.category = '*' OR t.category = b.category)
     WHERE b.user_id = ? AND b.month = ?
     GROUP BY b.id
     ORDER BY b.currency, b.category`,
    [BUDGET_WARNING_PERCENT, start, end, userId, month]
  );
}

router.get(
  '/categories',
  asyncHandler(async (req, res) => {
    const custom = await query(
      'SELECT id, type, name, created_at, updated_at FROM finance_categories WHERE user_id = ? ORDER BY type, name',
      [req.user.id]
    );
    res.json({
      preferred_currency: await getPreferredCurrency(req.user.id),
      categories: [
        ...Object.entries(DEFAULT_CATEGORIES).flatMap(([type, names]) =>
          names.map((name) => ({ id: null, type, name, is_default: true }))
        ),
        ...custom.map((item) => ({ ...item, is_default: false })),
      ],
    });
  })
);

router.post(
  '/categories',
  validate(categorySchema),
  asyncHandler(async (req, res) => {
    const { type, name } = req.body;
    if (isBuiltInCategory(type, name)) throw conflict('That category is already available by default');
    try {
      const [result] = await pool.execute(
        'INSERT INTO finance_categories (user_id, type, name) VALUES (?, ?, ?)',
        [req.user.id, type, name]
      );
      const [rows] = await pool.execute(
        'SELECT id, type, name, created_at, updated_at FROM finance_categories WHERE id = ? AND user_id = ?',
        [result.insertId, req.user.id]
      );
      res.status(201).json({ category: { ...rows[0], is_default: false } });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw conflict('This category already exists');
      throw error;
    }
  })
);

router.patch(
  '/categories/:id',
  validate(categoryUpdateSchema),
  asyncHandler(async (req, res) => {
    const categoryId = idSchema.parse(req.params.id);
    const [existingRows] = await pool.execute(
      'SELECT id, type, name FROM finance_categories WHERE id = ? AND user_id = ? LIMIT 1',
      [categoryId, req.user.id]
    );
    const existing = existingRows[0];
    if (!existing) throw notFound('Category not found');
    const { name } = req.body;
    if (isBuiltInCategory(existing.type, name)) throw conflict('That category is already available by default');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [duplicates] = await connection.execute(
        'SELECT id FROM finance_categories WHERE user_id = ? AND type = ? AND name = ? AND id <> ? LIMIT 1',
        [req.user.id, existing.type, name, categoryId]
      );
      if (duplicates[0]) throw conflict('This category already exists');

      await connection.execute(
        'UPDATE transactions SET category = ? WHERE user_id = ? AND type = ? AND category = ? AND savings_goal_id IS NULL',
        [name, req.user.id, existing.type, existing.name]
      );
      if (existing.type === 'expense') {
        await connection.execute(
          'UPDATE budgets SET category = ? WHERE user_id = ? AND category = ?',
          [name, req.user.id, existing.name]
        );
      }
      await connection.execute(
        'UPDATE finance_categories SET name = ? WHERE id = ? AND user_id = ?',
        [name, categoryId, req.user.id]
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') throw conflict('A budget with the new category name already exists');
      throw error;
    } finally {
      connection.release();
    }
    const [rows] = await pool.execute(
      'SELECT id, type, name, created_at, updated_at FROM finance_categories WHERE id = ? AND user_id = ?',
      [categoryId, req.user.id]
    );
    res.json({ category: { ...rows[0], is_default: false } });
  })
);

router.delete(
  '/categories/:id',
  asyncHandler(async (req, res) => {
    const categoryId = idSchema.parse(req.params.id);
    const [rows] = await pool.execute(
      'SELECT type, name FROM finance_categories WHERE id = ? AND user_id = ? LIMIT 1',
      [categoryId, req.user.id]
    );
    const category = rows[0];
    if (!category) throw notFound('Category not found');
    const [usage] = await pool.execute(
      `SELECT
         EXISTS(SELECT 1 FROM transactions WHERE user_id = ? AND type = ? AND category = ? AND savings_goal_id IS NULL) AS transaction_used,
         EXISTS(SELECT 1 FROM budgets WHERE user_id = ? AND category = ?) AS budget_used`,
      [req.user.id, category.type, category.name, req.user.id, category.name]
    );
    if (usage[0].transaction_used || usage[0].budget_used) {
      throw conflict('This category is in use. Rename it to preserve its history instead of deleting it.');
    }
    await pool.execute('DELETE FROM finance_categories WHERE id = ? AND user_id = ?', [categoryId, req.user.id]);
    res.status(204).end();
  })
);

router.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    const parsed = transactionQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { from, to, q, type, category, currency, limit } = parsed.data;
    const clauses = ['user_id = ?', 'savings_goal_id IS NULL'];
    const params = [req.user.id];
    if (from) {
      clauses.push('txn_date >= ?');
      params.push(from);
    }
    if (to) {
      clauses.push('txn_date <= ?');
      params.push(to);
    }
    if (q) {
      clauses.push('(description LIKE ? OR notes LIKE ? OR category LIKE ?)');
      const term = `%${q}%`;
      params.push(term, term, term);
    }
    if (type) {
      clauses.push('type = ?');
      params.push(type);
    }
    if (category) {
      clauses.push('category = ?');
      params.push(category);
    }
    if (currency) {
      clauses.push('currency = ?');
      params.push(currency);
    }
    const transactions = await query(
      `SELECT id, type, CAST(amount AS CHAR) AS amount, category, CAST(currency AS CHAR) AS currency,
              payment_method, description, notes, txn_date, created_at, updated_at
       FROM transactions WHERE ${clauses.join(' AND ')} ORDER BY txn_date DESC, id DESC LIMIT ${toSqlLimit(limit, 50)}`,
      params
    );
    res.json({ transactions });
  })
);

router.post(
  '/transactions',
  validate(createTransactionSchema),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    data.currency ||= await getPreferredCurrency(req.user.id);
    data.payment_method ??= null;
    data.description ??= null;
    data.notes ??= null;
    await assertCategory(req.user.id, data.type, data.category);
    const [result] = await pool.execute(
      `INSERT INTO transactions
       (user_id, type, amount, category, currency, payment_method, description, notes, txn_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id, data.type, data.amount, data.category, data.currency,
        data.payment_method, data.description, data.notes, data.txn_date,
      ]
    );
    res.status(201).json({ transaction: await loadOwnedTransaction(req.user.id, String(result.insertId)) });
  })
);

router.get(
  '/transactions/:id',
  asyncHandler(async (req, res) => {
    res.json({ transaction: await loadOwnedTransaction(req.user.id, idSchema.parse(req.params.id)) });
  })
);

router.patch(
  '/transactions/:id',
  validate(updateTransactionSchema),
  asyncHandler(async (req, res) => {
    const transactionId = idSchema.parse(req.params.id);
    const current = await loadOwnedTransaction(req.user.id, transactionId);
    const data = req.body;
    const type = data.type ?? current.type;
    const category = data.category ?? current.category;
    if (data.type !== undefined || data.category !== undefined) await assertCategory(req.user.id, type, category);

    const columns = {
      type: 'type',
      amount: 'amount',
      category: 'category',
      currency: 'currency',
      payment_method: 'payment_method',
      description: 'description',
      notes: 'notes',
      txn_date: 'txn_date',
    };
    const entries = Object.entries(data).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    await pool.execute(
      `UPDATE transactions SET ${assignments.join(', ')} WHERE id = ? AND user_id = ? AND savings_goal_id IS NULL`,
      [...entries.map(([, value]) => value), transactionId, req.user.id]
    );
    res.json({ transaction: await loadOwnedTransaction(req.user.id, transactionId) });
  })
);

router.delete(
  '/transactions/:id',
  asyncHandler(async (req, res) => {
    const transactionId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'DELETE FROM transactions WHERE id = ? AND user_id = ? AND savings_goal_id IS NULL',
      [transactionId, req.user.id]
    );
    if (!result.affectedRows) throw notFound('Transaction not found');
    res.status(204).end();
  })
);

router.get(
  '/budgets',
  asyncHandler(async (req, res) => {
    const month = monthSchema.parse(req.query.month);
    res.json({ budgets: await budgetRows(req.user.id, month), warning_percent: BUDGET_WARNING_PERCENT });
  })
);

router.post(
  '/budgets',
  validate(createBudgetSchema),
  asyncHandler(async (req, res) => {
    const data = { ...req.body };
    data.currency ||= await getPreferredCurrency(req.user.id);
    if (data.category !== '*') await assertCategory(req.user.id, 'expense', data.category);
    let result;
    try {
      [result] = await pool.execute(
        'INSERT INTO budgets (user_id, category, month, amount, currency) VALUES (?, ?, ?, ?, ?)',
        [req.user.id, data.category, data.month, data.amount, data.currency]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw conflict('A budget already exists for that category, month and currency');
      throw error;
    }
    res.status(201).json({ budget: await loadOwnedBudget(req.user.id, String(result.insertId)) });
  })
);

router.patch(
  '/budgets/:id',
  validate(updateBudgetSchema),
  asyncHandler(async (req, res) => {
    const budgetId = idSchema.parse(req.params.id);
    const current = await loadOwnedBudget(req.user.id, budgetId);
    const data = req.body;
    if (data.category !== undefined && data.category !== '*') {
      await assertCategory(req.user.id, 'expense', data.category);
    }
    const columns = { category: 'category', month: 'month', amount: 'amount', currency: 'currency' };
    const entries = Object.entries(data).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    try {
      await pool.execute(
        `UPDATE budgets SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
        [...entries.map(([, value]) => value), budgetId, req.user.id]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw conflict('A budget already exists for that category, month and currency');
      throw error;
    }
    const updated = await loadOwnedBudget(req.user.id, budgetId);
    res.json({ budget: updated, previous_month: current.month });
  })
);

router.delete(
  '/budgets/:id',
  asyncHandler(async (req, res) => {
    const budgetId = idSchema.parse(req.params.id);
    const [result] = await pool.execute('DELETE FROM budgets WHERE id = ? AND user_id = ?', [budgetId, req.user.id]);
    if (!result.affectedRows) throw notFound('Budget not found');
    res.status(204).end();
  })
);

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const month = monthSchema.parse(req.query.month);
    const [start, end] = monthRange(month);
    const [totals, recent, budgets, budgetRemaining] = await Promise.all([
      query(
        `SELECT CAST(currency AS CHAR) AS currency,
                CAST(COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS CHAR) AS income,
                CAST(COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS CHAR) AS expenses,
                CAST(COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) AS CHAR) AS net_cash_flow
         FROM transactions WHERE user_id = ? AND savings_goal_id IS NULL AND txn_date >= ? AND txn_date < ?
         GROUP BY currency ORDER BY currency`,
        [req.user.id, start, end]
      ),
      query(
        `SELECT id, type, CAST(amount AS CHAR) AS amount, category, CAST(currency AS CHAR) AS currency,
                description, txn_date
         FROM transactions WHERE user_id = ? AND savings_goal_id IS NULL ORDER BY txn_date DESC, id DESC LIMIT 5`,
        [req.user.id]
      ),
      budgetRows(req.user.id, month),
      query(
        `SELECT calc.currency, CAST(SUM(calc.remaining) AS CHAR) AS remaining
         FROM (
           SELECT b.currency, b.category, b.amount - COALESCE(SUM(t.amount), 0) AS remaining
           FROM budgets b
           LEFT JOIN transactions t
             ON t.user_id = b.user_id AND t.type = 'expense' AND t.currency = b.currency
            AND t.txn_date >= ? AND t.txn_date < ?
            AND t.savings_goal_id IS NULL
            AND (b.category = '*' OR t.category = b.category)
           WHERE b.user_id = ? AND b.month = ?
           GROUP BY b.id
         ) AS calc
         WHERE calc.category = '*'
            OR NOT EXISTS (
              SELECT 1 FROM budgets overall
              WHERE overall.user_id = ? AND overall.month = ? AND overall.currency = calc.currency AND overall.category = '*'
            )
         GROUP BY calc.currency`,
        [start, end, req.user.id, month, req.user.id, month]
      ),
    ]);
    res.json({
      month,
      preferred_currency: await getPreferredCurrency(req.user.id),
      warning_percent: BUDGET_WARNING_PERCENT,
      totals,
      budget_remaining: budgetRemaining,
      budgets,
      recent_transactions: recent,
    });
  })
);

router.get(
  '/analytics',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ from: dateSchema, to: dateSchema }).strict()
      .refine(({ from, to }) => from <= to, 'Start date must be on or before end date')
      .safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { from, to } = parsed.data;
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (days > 366) throw conflict('Analytics date range cannot exceed 367 days');

    const [monthly, categories] = await Promise.all([
      query(
        `WITH monthly AS (
           SELECT DATE_FORMAT(txn_date, '%Y-%m') AS month, currency,
                  SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END) AS income_total,
                  SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expense_total
           FROM transactions
           WHERE user_id = ? AND savings_goal_id IS NULL AND txn_date >= ? AND txn_date <= ?
           GROUP BY DATE_FORMAT(txn_date, '%Y-%m'), currency
         ), scaled AS (
           SELECT monthly.*,
                  MAX(GREATEST(income_total, expense_total)) OVER (PARTITION BY currency) AS max_total
           FROM monthly
         )
         SELECT month, CAST(currency AS CHAR) AS currency,
                CAST(income_total AS CHAR) AS income,
                CAST(expense_total AS CHAR) AS expenses,
                ROUND(CASE WHEN max_total = 0 THEN 0 ELSE income_total * 100 / max_total END, 1) AS income_percent,
                ROUND(CASE WHEN max_total = 0 THEN 0 ELSE expense_total * 100 / max_total END, 1) AS expense_percent
         FROM scaled ORDER BY month, currency`,
        [req.user.id, from, to]
      ),
      query(
        `WITH category_totals AS (
           SELECT currency, category, SUM(amount) AS total
           FROM transactions
           WHERE user_id = ? AND savings_goal_id IS NULL AND type = 'expense' AND txn_date >= ? AND txn_date <= ?
           GROUP BY currency, category
         )
         SELECT CAST(currency AS CHAR) AS currency, category, CAST(total AS CHAR) AS amount,
                ROUND(total * 100 / SUM(total) OVER (PARTITION BY currency), 1) AS share_percent
         FROM category_totals ORDER BY currency, total DESC`,
        [req.user.id, from, to]
      ),
    ]);
    res.json({ from, to, monthly, expense_categories: categories });
  })
);

export default router;
