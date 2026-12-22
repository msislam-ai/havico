import assert from 'node:assert/strict';
import test from 'node:test';
import savingsGoalsRouter, { loadOwnedContribution, loadOwnedSavingsGoal } from '../src/routes/savingsGoals.js';
import productivityRouter from '../src/routes/productivity.js';
import searchRouter from '../src/routes/search.js';
import { requireAuth } from '../src/middleware/auth.js';

test('Batch B APIs require Firebase authentication', () => {
  for (const router of [savingsGoalsRouter, productivityRouter, searchRouter]) {
    assert.equal(router.stack[0].handle, requireAuth);
  }
});

test('savings goal totals use linked ledger entries and enforce ownership', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      return [params[1] === 41 ? [{ id: 8, saved_amount: '125.00', contribution_count: 2 }] : []];
    },
  };

  assert.deepEqual(await loadOwnedSavingsGoal(41, '8', executor), {
    id: 8,
    saved_amount: '125.00',
    contribution_count: 2,
  });
  assert.match(statements[0].sql, /sg\.id = \? AND sg\.user_id = \?/);
  assert.match(statements[0].sql, /SUM\(CASE WHEN t\.currency = sg\.currency THEN t\.amount ELSE 0 END\)/);
  assert.deepEqual(statements[0].params, ['8', 41]);
  await assert.rejects(loadOwnedSavingsGoal(42, '8', executor), (error) => error.status === 404);
});

test('savings contribution lookup is scoped to user, goal and linked transaction', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      return [params[1] === 41 && params[2] === '8' ? [{ id: 9, amount: '25.00' }] : []];
    },
  };

  assert.deepEqual(await loadOwnedContribution(41, '8', '9', executor), { id: 9, amount: '25.00' });
  assert.match(statements[0].sql, /id = \? AND user_id = \? AND savings_goal_id = \?/);
  await assert.rejects(loadOwnedContribution(42, '8', '9', executor), (error) => error.status === 404);
});
