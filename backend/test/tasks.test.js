import assert from 'node:assert/strict';
import test from 'node:test';
import tasksRouter, { loadOwnedTask, rankTasks } from '../src/routes/tasks.js';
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

test('smart task ranking puts overdue and high-priority tasks ahead of newly added low-priority tasks', () => {
  const today = '2026-12-24';
  const ranked = rankTasks([
    { id: 100, title: 'New low task', priority: 'low', status: 'pending', due_date: today },
    { id: 10, title: 'Older urgent today', priority: 'urgent', status: 'pending', due_date: today },
    { id: 11, title: 'Overdue medium task', priority: 'medium', status: 'pending', due_date: '2026-12-22' },
    { id: 12, title: 'Completed urgent', priority: 'urgent', status: 'completed', due_date: today },
    { id: 13, title: 'Older high today', priority: 'high', status: 'in_progress', due_date: today },
    { id: 200, title: 'Newer high today', priority: 'high', status: 'pending', due_date: today },
  ], today);

  assert.deepEqual(ranked.map((t) => t.title), [
    'Overdue medium task',
    'Older urgent today',
    'Older high today',
    'Newer high today',
    'New low task',
    'Completed urgent',
  ]);
});
