import assert from 'node:assert/strict';
import test from 'node:test';
import financeRouter, { amountSchema, loadOwnedTransaction } from '../src/routes/finance.js';
import { requireAuth } from '../src/middleware/auth.js';

test('finance accepts exact positive DECIMAL(14,2) strings without coercing to floating point', () => {
  for (const value of ['0.01', '12', '12.3', '999999999999.99']) {
    assert.equal(amountSchema.safeParse(value).success, true);
  }
  for (const value of ['0', '0.00', '-1.00', '1.001', '1000000000000.00', 1.25]) {
    assert.equal(amountSchema.safeParse(value).success, false);
  }
});

test('finance routes apply Firebase authentication before every endpoint', () => {
  assert.equal(financeRouter.stack[0].handle, requireAuth);
});

test('transaction lookup scopes IDs to the authenticated user', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      return [params[1] === 41 ? [{ id: 8, user_id: 41, amount: '19.99' }] : []];
    },
  };

  assert.deepEqual(await loadOwnedTransaction(41, '8', executor), { id: 8, user_id: 41, amount: '19.99' });
  assert.match(statements[0].sql, /id = \? AND user_id = \?/);
  assert.match(statements[0].sql, /savings_goal_id IS NULL/);
  assert.deepEqual(statements[0].params, ['8', 41]);
  await assert.rejects(loadOwnedTransaction(42, '8', executor), (error) => error.status === 404);
});
