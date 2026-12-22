import assert from 'node:assert/strict';
import test from 'node:test';
import projectsRouter, { loadOwnedProject, projectProgress } from '../src/routes/projects.js';
import { requireAuth } from '../src/middleware/auth.js';

test('project progress is based on completed tasks and handles empty projects', () => {
  assert.equal(projectProgress(0, 0), 0);
  assert.equal(projectProgress(3, 1), 33);
  assert.equal(projectProgress(4, 4), 100);
});

test('projects router applies Firebase authentication before its endpoints', () => {
  assert.equal(projectsRouter.stack[0].handle, requireAuth);
});

test('project lookup scopes the project ID to the authenticated user', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      return [params[1] === 41 ? [{ id: 8, user_id: 41 }] : []];
    },
  };

  assert.deepEqual(await loadOwnedProject(41, '8', executor), { id: 8, user_id: 41 });
  assert.match(statements[0].sql, /p\.id = \? AND p\.user_id = \?/);
  assert.deepEqual(statements[0].params, ['8', 41]);
  await assert.rejects(loadOwnedProject(42, '8', executor), (error) => error.status === 404);
});
