import assert from 'node:assert/strict';
import test from 'node:test';
import goalsRouter from '../src/routes/goals.js';
import { requireAuth } from '../src/middleware/auth.js';
import { calculateGoalProgress, loadOwnedGoal, loadOwnedGoalMilestone } from '../src/services/goals.js';

test('manual goal progress uses current value against its target', () => {
  const goal = calculateGoalProgress({
    progress_method: 'manual',
    current_value: '1.25',
    target_value: '2.50',
    total_milestones: '0',
    completed_milestones: '0',
  });

  assert.equal(goal.progress_percent, 50);
  assert.equal(goal.total_milestones, 0);
});

test('milestone progress is calculated from completed milestone records', () => {
  assert.equal(calculateGoalProgress({
    progress_method: 'milestones',
    total_milestones: '3',
    completed_milestones: '1',
  }).progress_percent, 33);
  assert.equal(calculateGoalProgress({
    progress_method: 'milestones',
    total_milestones: '0',
    completed_milestones: '0',
  }).progress_percent, 0);
});

test('goals router applies Firebase authentication before its endpoints', () => {
  assert.equal(goalsRouter.stack[0].handle, requireAuth);
});

test('goal and milestone lookups scope IDs to the authenticated user', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('WHERE id = ? AND goal_id = ? AND user_id = ?')) {
        return [params[2] === 41 ? [{ id: 9, user_id: 41, goal_id: 8, completed_at: null }] : []];
      }
      return [params[1] === 41 ? [{
        id: 8,
        user_id: 41,
        progress_method: 'manual',
        current_value: '0.00',
        target_value: '10.00',
        total_milestones: 0,
        completed_milestones: 0,
      }] : []];
    },
  };

  assert.equal((await loadOwnedGoal(41, '8', executor)).id, 8);
  assert.deepEqual(statements[0].params, ['8', 41]);
  await assert.rejects(loadOwnedGoal(42, '8', executor), (error) => error.status === 404);
  assert.equal((await loadOwnedGoalMilestone(41, '8', '9', executor)).id, 9);
  assert.deepEqual(statements.at(-1).params, ['9', '8', 41]);
  await assert.rejects(loadOwnedGoalMilestone(42, '8', '9', executor), (error) => error.status === 404);
});
