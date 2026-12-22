import assert from 'node:assert/strict';
import test from 'node:test';
import tasksRouter, { loadOwnedTask } from '../src/routes/tasks.js';
import { requireAuth } from '../src/middleware/auth.js';

test('task and subtask endpoints require Firebase authentication', () => {
  assert.equal(tasksRouter.stack[0].handle, requireAuth);
});

test('task lookup includes progress and scopes the task to its authenticated owner', async () => {
  let captured;
  const executor = {
    async execute(sql, params) {
      captured = { sql, params };
      return [[{ id: '51', user_id: '9', status: 'todo', subtask_total: 3, subtask_done: 2 }]];
    },
  };
  const task = await loadOwnedTask('9', '51', executor);
  assert.match(captured.sql, /WHERE t\.id = \? AND t\.user_id = \?/);
  assert.deepEqual(captured.params, ['51', '9']);
  assert.equal(task.status, 'pending');
  assert.equal(task.subtask_total, 3);
  assert.equal(task.subtask_done, 2);
});
