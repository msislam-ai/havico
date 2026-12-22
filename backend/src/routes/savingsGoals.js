import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { amountSchema } from './finance.js';
import { asyncHandler, conflict, notFound } from '../utils/errors.js';

const router = Router();
router.use(requireAuth);

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');
const currencySchema = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code');
const optionalText = (max) => z.string().trim().max(max).nullable().or(z.literal('').transform(() => null));

const goalFields = {
  name: z.string().trim().min(1).max(160),
  target_amount: amountSchema,
  deadline: dateSchema.nullable(),
  currency: currencySchema,
};
const createGoalSchema = z.object({
  name: goalFields.name,
  target_amount: goalFields.target_amount,
  deadline: goalFields.deadline.optional(),
  currency: goalFields.currency.optional(),
}).strict();
const updateGoalSchema = z.object(goalFields).partial().strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');
const archiveSchema = z.object({ archived: z.boolean() }).strict();
const contributionSchema = z.object({
  amount: amountSchema,
  txn_date: dateSchema,
  description: optionalText(300).optional(),
}).strict();

export async function loadOwnedSavingsGoal(userId, goalId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT sg.id, sg.name, CAST(sg.target_amount AS CHAR) AS target_amount,
            CAST(sg.currency AS CHAR) AS currency, sg.deadline, sg.archived_at,
            sg.created_at, sg.updated_at,
            CAST(COALESCE(sg.saved_amount, 0) + COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0) AS CHAR) AS saved_amount,
            CAST(GREATEST(0, sg.target_amount - COALESCE(sg.saved_amount, 0) - COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0)) AS CHAR) AS remaining_amount,
            CASE WHEN sg.target_amount <= 0 THEN 0
                 ELSE ROUND(LEAST(100, (COALESCE(sg.saved_amount, 0) + COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0)) * 100 / sg.target_amount), 1)
            END AS progress_percent,
            COUNT(t.id) AS contribution_count
     FROM savings_goals sg
     LEFT JOIN transactions t
       ON t.user_id = sg.user_id AND t.savings_goal_id = sg.id
      AND t.type = 'expense'
     WHERE sg.id = ? AND sg.user_id = ?
     GROUP BY sg.id
     LIMIT 1`,
    [goalId, userId]
  );
  if (!rows[0]) throw notFound('Savings goal not found');
  return rows[0];
}

async function getPreferredCurrency(userId) {
  const [row] = await query('SELECT currency FROM user_preferences WHERE user_id = ? LIMIT 1', [userId]);
  return row?.currency || 'BDT';
}

export async function loadOwnedContribution(userId, goalId, transactionId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT id, CAST(amount AS CHAR) AS amount, txn_date, description, created_at, updated_at
     FROM transactions
     WHERE id = ? AND user_id = ? AND savings_goal_id = ? AND type = 'expense'
     LIMIT 1`,
    [transactionId, userId, goalId]
  );
  if (!rows[0]) throw notFound('Contribution not found');
  return rows[0];
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ include_archived: z.enum(['true', 'false']).default('false') }).strict().safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const whereArchived = parsed.data.include_archived === 'true' ? '' : 'AND sg.archived_at IS NULL';
    const goals = await query(
      `SELECT sg.id, sg.name, CAST(sg.target_amount AS CHAR) AS target_amount,
              CAST(sg.currency AS CHAR) AS currency, sg.deadline, sg.archived_at,
              sg.created_at, sg.updated_at,
              CAST(COALESCE(sg.saved_amount, 0) + COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0) AS CHAR) AS saved_amount,
              CAST(GREATEST(0, sg.target_amount - COALESCE(sg.saved_amount, 0) - COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0)) AS CHAR) AS remaining_amount,
              CASE WHEN sg.target_amount <= 0 THEN 0
                   ELSE ROUND(LEAST(100, (COALESCE(sg.saved_amount, 0) + COALESCE(SUM(CASE WHEN t.currency = sg.currency THEN t.amount ELSE 0 END), 0)) * 100 / sg.target_amount), 1)
              END AS progress_percent,
              COUNT(t.id) AS contribution_count
       FROM savings_goals sg
       LEFT JOIN transactions t
         ON t.user_id = sg.user_id AND t.savings_goal_id = sg.id
        AND t.type = 'expense'
       WHERE sg.user_id = ? ${whereArchived}
       GROUP BY sg.id
       ORDER BY sg.archived_at IS NOT NULL, sg.deadline IS NULL, sg.deadline, sg.updated_at DESC`,
      [req.user.id]
    );
    res.json({ goals, preferred_currency: await getPreferredCurrency(req.user.id) });
  })
);

router.post(
  '/',
  validate(createGoalSchema),
  asyncHandler(async (req, res) => {
    const { name, target_amount } = req.body;
    const deadline = req.body.deadline ?? null;
    const currency = req.body.currency ?? await getPreferredCurrency(req.user.id);
    const [result] = await pool.execute(
      `INSERT INTO savings_goals (user_id, name, target_amount, saved_amount, currency, deadline)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [req.user.id, name, target_amount, currency, deadline]
    );
    res.status(201).json({ goal: await loadOwnedSavingsGoal(req.user.id, String(result.insertId)) });
  })
);

router.get(
  '/:id/contributions',
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    await loadOwnedSavingsGoal(req.user.id, goalId);
    const contributions = await query(
      `SELECT id, CAST(amount AS CHAR) AS amount, CAST(currency AS CHAR) AS currency,
              txn_date, description, created_at, updated_at
       FROM transactions
       WHERE user_id = ? AND savings_goal_id = ? AND type = 'expense'
       ORDER BY txn_date DESC, id DESC`,
      [req.user.id, goalId]
    );
    res.json({ contributions });
  })
);

router.post(
  '/:id/contributions',
  validate(contributionSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const goal = await loadOwnedSavingsGoal(req.user.id, goalId);
    if (goal.archived_at) throw conflict('Restore this savings goal before adding a contribution');
    const { amount, txn_date } = req.body;
    const description = req.body.description ?? null;
    const [result] = await pool.execute(
      `INSERT INTO transactions
       (user_id, type, amount, category, currency, description, txn_date, savings_goal_id)
       VALUES (?, 'expense', ?, 'Savings contribution', ?, ?, ?, ?)`,
      [req.user.id, amount, goal.currency, description, txn_date, goalId]
    );
    res.status(201).json({
      contribution: await loadOwnedContribution(req.user.id, goalId, String(result.insertId)),
      goal: await loadOwnedSavingsGoal(req.user.id, goalId),
    });
  })
);

router.patch(
  '/:id/contributions/:transactionId',
  validate(contributionSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const transactionId = idSchema.parse(req.params.transactionId);
    await loadOwnedContribution(req.user.id, goalId, transactionId);
    await pool.execute(
      `UPDATE transactions
       SET amount = ?, txn_date = ?, description = ?
       WHERE id = ? AND user_id = ? AND savings_goal_id = ? AND type = 'expense'`,
      [req.body.amount, req.body.txn_date, req.body.description ?? null, transactionId, req.user.id, goalId]
    );
    res.json({
      contribution: await loadOwnedContribution(req.user.id, goalId, transactionId),
      goal: await loadOwnedSavingsGoal(req.user.id, goalId),
    });
  })
);

router.patch(
  '/:id/archive',
  validate(archiveSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    await loadOwnedSavingsGoal(req.user.id, goalId);
    await pool.execute(
      'UPDATE savings_goals SET archived_at = ? WHERE id = ? AND user_id = ?',
      [req.body.archived ? new Date() : null, goalId, req.user.id]
    );
    res.json({ goal: await loadOwnedSavingsGoal(req.user.id, goalId) });
  })
);

router.patch(
  '/:id',
  validate(updateGoalSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const current = await loadOwnedSavingsGoal(req.user.id, goalId);
    const data = req.body;
    if (data.currency && data.currency !== current.currency && Number(current.contribution_count) > 0) {
      throw conflict('Currency cannot be changed after contributions have been recorded');
    }
    const columns = { name: 'name', target_amount: 'target_amount', deadline: 'deadline', currency: 'currency' };
    const entries = Object.entries(data).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    await pool.execute(
      `UPDATE savings_goals SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
      [...entries.map(([, value]) => value), goalId, req.user.id]
    );
    res.json({ goal: await loadOwnedSavingsGoal(req.user.id, goalId) });
  })
);

export default router;
