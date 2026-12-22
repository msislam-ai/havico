import assert from 'node:assert/strict';
import test from 'node:test';
import dailyReviewsRouter, { loadDailyReviewDay } from '../src/routes/dailyReviews.js';
import { requireAuth } from '../src/middleware/auth.js';

test('daily review endpoints require Firebase authentication', () => {
  assert.equal(dailyReviewsRouter.stack[0].handle, requireAuth);
});

test('daily review task snapshots use timezone bounds and authenticated ownership', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM tasks')) {
        return [[
          { id: '1', title: 'Done today', completed_at: '2026-03-08 15:00:00' },
          { id: '2', title: 'Due today', completed_at: null },
        ]];
      }
      return [[{
        mood: 4,
        energy: 3,
        reflection: 'Good progress',
        completed_tasks: '[]',
        incomplete_tasks: null,
        tomorrow_priorities: '["Prepare review"]',
        updated_at: '2026-03-08 20:00:00',
      }]];
    },
  };

  const result = await loadDailyReviewDay('user-8', 'America/New_York', '2026-03-08', executor);
  assert.deepEqual(statements[0].params, ['user-8', '2026-03-08 05:00:00', '2026-03-09 04:00:00', '2026-03-08']);
  assert.match(statements[0].sql, /completed_at >= \? AND completed_at < \?/);
  assert.match(statements[0].sql, /completed_at IS NULL AND due_date = \? AND status <> 'completed'/);
  assert.deepEqual(statements[1].params, ['user-8', '2026-03-08']);
  assert.deepEqual(result.tasks.completed, []);
  assert.equal(result.tasks.incomplete[0].title, 'Due today');
  assert.deepEqual(result.review.tomorrow_priorities, ['Prepare review']);
});
