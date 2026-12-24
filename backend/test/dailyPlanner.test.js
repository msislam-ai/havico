import assert from 'node:assert/strict';
import test from 'node:test';
import plannerRouter from '../src/routes/planner.js';
import { requireAuth } from '../src/middleware/auth.js';
import {
  computeWorkloadSummary,
  getAvailableSlots,
  scoreTaskForPlan,
  selectTopFocus,
  suggestTasks,
} from '../src/services/dailyPlanner.js';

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

test('available slots respect user waking hours window to avoid late-night scheduling', () => {
  const slots = getAvailableSlots(
    '2026-12-22',
    'UTC',
    [{ kind: 'event', starts_at: '2026-12-22T10:00:00.000Z', ends_at: '2026-12-22T11:00:00.000Z', status: 'scheduled' }],
    Date.parse('2026-12-21T12:00:00.000Z'),
    { windowStart: '08:00', windowEnd: '20:00' }
  );

  assert.deepEqual(slots.map(({ start_time, end_time }) => [start_time, end_time]), [
    ['08:00', '10:00'],
    ['11:00', '20:00'],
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

test('intelligent scoring weights urgency, deadlines, progress, and active project importance with explanations', () => {
  const urgentToday = scoreTaskForPlan({
    priority: 'urgent', status: 'in_progress', due_date: '2026-12-22', project_status: 'active', project_priority: 'high', project_name: 'Launch',
  }, '2026-12-22');
  const overdueLow = scoreTaskForPlan({
    priority: 'low', status: 'pending', due_date: '2026-12-21',
  }, '2026-12-22');
  const laterLow = scoreTaskForPlan({
    priority: 'low', status: 'pending', due_date: '2026-12-30',
  }, '2026-12-22');

  assert.equal(urgentToday.score > overdueLow.score, true);
  assert.equal(overdueLow.overdue, true);
  assert.equal(overdueLow.days_overdue, 1);
  assert.equal(overdueLow.score > laterLow.score, true);
  assert.equal(urgentToday.reason.includes('Due today'), true);
  assert.equal(urgentToday.reason.includes('Urgent priority'), true);
});

test('smart suggestions insert break buffers and defer tasks beyond the comfortable daily load cap', () => {
  const slotStart = Date.parse('2026-12-22T09:00:00.000Z');
  const slotEnd = Date.parse('2026-12-22T14:00:00.000Z');
  const result = suggestTasks([
    { id: 1, title: 'Deep report', priority: 'urgent', due_date: '2026-12-22', estimated_min: 60, status: 'pending' },
    { id: 2, title: 'Review PRs', priority: 'high', due_date: '2026-12-22', estimated_min: 45, status: 'pending' },
    { id: 3, title: 'Organize docs', priority: 'low', due_date: '2026-12-28', estimated_min: 60, status: 'pending' },
  ], [{ start_epoch: slotStart, end_epoch: slotEnd }], 30, 'UTC', {
    planDate: '2026-12-22',
    breakMin: 10,
    maxDailyMin: 110,
    includeMeta: true,
  });

  assert.equal(result.suggestions.length, 2);
  assert.equal(result.suggestions[0].start_time, '09:00');
  assert.equal(result.suggestions[0].end_time, '10:00');
  assert.equal(result.suggestions[0].break_after_min, 10);
  // Second task starts AFTER the 10-minute break!
  assert.equal(result.suggestions[1].start_time, '10:10');
  assert.equal(result.suggestions[1].end_time, '10:55');
  // Third task deferred to avoid overloading the day
  assert.equal(result.overflow.length, 1);
  assert.equal(result.overflow[0].title, 'Organize docs');
  assert.equal(result.overflow[0].defer_reason.includes('overloading'), true);
});

test('workload summary flags overloaded days and selectTopFocus surfaces urgent tasks or missed habits', () => {
  const workload = computeWorkloadSummary({
    availableSlots: [{ duration_min: 20 }],
    fixedItems: [{ all_day: false, starts_at: '2026-12-22T09:00:00.000Z', ends_at: '2026-12-22T12:00:00.000Z' }],
    scheduledTaskMinutes: 240,
    suggestedMinutes: 0,
    maxDailyMin: 200,
    overflowCount: 2,
  });
  assert.equal(workload.is_overloaded, true);
  assert.equal(workload.fixed_minutes, 180);

  const habitFocus = selectTopFocus([], [
    { id: '9', name: 'Morning Run', completed: false, missed_yesterday: true, reason: 'Missed yesterday · keep your comeback going' },
  ]);
  assert.equal(habitFocus.kind, 'habit');
  assert.equal(habitFocus.title, 'Morning Run');

  const taskFocus = selectTopFocus([
    { task_id: '5', title: 'Pay rent', priority: 'urgent', overdue: true, score: 90, start_time: '09:00', end_time: '09:15', duration_min: 15, reason: 'Overdue by 1 day · Urgent priority' },
  ], [
    { id: '9', name: 'Morning Run', completed: false, missed_yesterday: true, reason: 'Missed yesterday' },
  ]);
  assert.equal(taskFocus.kind, 'task');
  assert.equal(taskFocus.title, 'Pay rent');
});
