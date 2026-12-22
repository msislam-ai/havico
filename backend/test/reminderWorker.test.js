import assert from 'node:assert/strict';
import test from 'node:test';
import { claimJobs, retryDelaySeconds } from '../src/services/reminderWorker.js';

test('reminder retries use capped exponential backoff', () => {
  assert.equal(retryDelaySeconds(0), 15);
  assert.equal(retryDelaySeconds(1), 15);
  assert.equal(retryDelaySeconds(4), 120);
  assert.equal(retryDelaySeconds(20), 3600);
});

test('job claiming atomically recovers expired processing locks after worker restarts', async () => {
  const statements = [];
  let committed = false;
  const connection = {
    async beginTransaction() {},
    async execute(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('SELECT * FROM reminder_jobs')) {
        return [[{ id: 8, attempts: 2, status: 'processing', locked_until: '2026-01-01 00:00:00' }]];
      }
      return [{ affectedRows: 1 }];
    },
    async commit() { committed = true; },
    async rollback() {},
    release() {},
  };
  const jobs = await claimJobs({ getConnection: async () => connection });
  assert.equal(committed, true);
  assert.equal(jobs[0].attempts, 3);
  assert.match(statements[0].sql, /status = 'processing'.*locked_until <= UTC_TIMESTAMP\(\)/s);
  assert.match(statements[0].sql, /FOR UPDATE SKIP LOCKED/);
  assert.deepEqual(statements[1].params, [8]);
});
