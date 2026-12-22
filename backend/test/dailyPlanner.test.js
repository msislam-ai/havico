import assert from 'node:assert/strict';
import test from 'node:test';
import plannerRouter from '../src/routes/planner.js';
import { requireAuth } from '../src/middleware/auth.js';
import { getAvailableSlots, suggestTasks } from '../src/services/dailyPlanner.js';

test('planner endpoints require Firebase authentication', () => {
  assert.equal(plannerRouter.stack[0].handle, requireAuth);
});

test('available slots subtract scheduled blocks but ignore all-day task deadlines', () => {
  const slots = getAvailableSlots('2026-12-22', 'UTC', [
    { kind: 'event', starts_at: '2026-12-22T10:00:00.000Z', ends_at: '2026-12-22T11:00:00.000Z', status: 'scheduled' },
    { kind: 'routine', starts_at: '2026-12-22T13:00:00.000Z', ends_at: '2026-12-22T14:00:00.000Z', status: 'scheduled' },
    { kind: 'task', starts_at: '2026-12-22T00:00:00.000Z', ends_at: '2026-12-23T00:00:00.000Z', status: 'todo' },
  ], Date.parse('2026-12-21T12:00:00.000Z'));

  assert.deepEqual(slots.map(({ start_time, end_time }) => [start_time, end_time]), [
    ['00:00', '10:00'],
    ['11:00', '13:00'],
    ['14:00', '00:00'],
  ]);
});

test('today availability rounds forward and task suggestions prioritize deadlines and fit available time', () => {
  const slots = getAvailableSlots('2026-12-21', 'UTC', [], Date.parse('2026-12-21T08:07:00.000Z'));
  assert.equal(slots[0].start_time, '08:15');

  const suggestions = suggestTasks([
    { id: 1, title: 'Later', priority: 'urgent', due_date: '2026-12-30', estimated_min: 30, status: 'pending' },
    { id: 2, title: 'Overdue', priority: 'low', due_date: '2026-12-20', estimated_min: 35, status: 'pending' },
    { id: 3, title: 'Due today', priority: 'high', due_date: '2026-12-21', estimated_min: 20, status: 'in_progress' },
  ], [{ start_epoch: 0, end_epoch: 60 * 60000 }], 25, 'UTC');

  assert.deepEqual(suggestions.map(({ title }) => title), ['Overdue', 'Due today']);
});
