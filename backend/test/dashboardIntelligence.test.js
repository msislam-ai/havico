import assert from 'node:assert/strict';
import test from 'node:test';
import dashboardRouter from '../src/routes/dashboard.js';
import { requireAuth } from '../src/middleware/auth.js';
import {
  buildImportantToday,
  buildNeedsAttention,
  buildRecentActivity,
  buildTodaysFocus,
  buildUpcoming,
} from '../src/services/dashboardIntelligence.js';
import {
  computeDailyProgressMetrics,
  summarizeSnapshotSeries,
} from '../src/services/dashboardHistory.js';

const TODAY = '2026-12-24';

test('dashboard endpoints require Firebase authentication', () => {
  assert.equal(dashboardRouter.stack[0].handle, requireAuth);
});

test('buildImportantToday prioritizes overdue, urgent, due-today, and active project importance while excluding completed and low future tasks', () => {
  const result = buildImportantToday({
    today: TODAY,
    projects: [
      { id: 10, name: 'Launch', status: 'active', priority: 'urgent', deadline: '2026-12-23' },
    ],
    goals: [
      { id: 20, title: 'Career', status: 'active', priority: 'high', category: 'work', archived_at: null },
    ],
    tasks: [
      { id: 1, title: 'Completed urgent', status: 'completed', priority: 'urgent', due_date: TODAY },
      { id: 2, title: 'New low later', status: 'pending', priority: 'low', due_date: '2026-12-30' },
      { id: 3, title: 'Today low', status: 'pending', priority: 'low', due_date: TODAY },
      { id: 4, title: 'Overdue medium', status: 'pending', priority: 'medium', due_date: '2026-12-22' },
      { id: 5, title: 'Overdue launch task', status: 'in_progress', priority: 'high', due_date: '2026-12-23', project_id: 10, project_name: 'Launch' },
      { id: 6, title: 'Urgent tomorrow', status: 'pending', priority: 'urgent', due_date: '2026-12-25' },
      { id: 7, title: 'Today goal-aligned', status: 'pending', priority: 'high', due_date: TODAY, category: 'work' },
    ],
    exams: [
      { id: 9, title: 'Algorithms Final', exam_date: TODAY, priority: 'high', preparation: 'in_progress' },
    ],
  });

  assert.equal(result.some((item) => item.title === 'Completed urgent'), false);
  assert.equal(result.some((item) => item.title === 'New low later'), false);
  assert.equal(result[0].title, 'Algorithms Final');
  assert.equal(result[1].title, 'Overdue launch task');
  assert.ok(result.findIndex((i) => i.title === 'Overdue medium') < result.findIndex((i) => i.title === 'Today low'));
  assert.ok(result.findIndex((i) => i.title === 'Today goal-aligned') < result.findIndex((i) => i.title === 'Today low'));
});

test('buildNeedsAttention combines overdue tasks, missed habits, overdue goals/projects, and imminent exams without completed items or duplicates', () => {
  const result = buildNeedsAttention({
    today: TODAY,
    overdueTasks: [
      { id: 1, title: 'Fix billing bug', status: 'pending', priority: 'urgent', due_date: '2026-12-21' },
      { id: 1, title: 'Fix billing bug', status: 'pending', priority: 'urgent', due_date: '2026-12-21' },
      { id: 2, title: 'Done overdue', status: 'completed', priority: 'urgent', due_date: '2026-12-20' },
    ],
    habitsToday: [
      { id: 3, name: 'Morning Run', completed: false, missed_yesterday: true, missed_last_scheduled: true, missed_count_7d: 2 },
      { id: 4, name: 'Read 20m', completed: true, missed_yesterday: true, missed_last_scheduled: true, missed_count_7d: 2 },
      { id: 5, name: 'Journal', completed: false, missed_yesterday: false, missed_last_scheduled: false, at_risk: true, missed_count_7d: 1 },
    ],
    overdueGoals: [
      { id: 6, title: 'Ship v2', status: 'active', priority: 'high', deadline: '2026-12-22', archived_at: null },
    ],
    overdueProjects: [
      { id: 7, name: 'Website Redesign', status: 'active', priority: 'medium', deadline: '2026-12-20' },
    ],
    upcomingExams: [
      { id: 8, title: 'Math Midterm', exam_date: '2026-12-25', priority: 'high', preparation: 'not_started' },
      { id: 9, title: 'Far Exam', exam_date: '2027-01-15', priority: 'high', preparation: 'not_started' },
    ],
  });

  const keys = result.map((item) => item.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys.includes('task:2'), false);
  assert.equal(keys.includes('habit:4'), false);
  assert.equal(keys.includes('exam:9'), false);
  assert.ok(keys.includes('task:1'));
  assert.ok(keys.includes('habit:3'));
  assert.ok(keys.includes('habit:5'));
  assert.ok(keys.includes('goal:6'));
  assert.ok(keys.includes('project:7'));
  assert.ok(keys.includes('exam:8'));
});

test('buildRecentActivity merges cross-domain created, updated, and completed items newest-first', () => {
  const result = buildRecentActivity({
    tasks: [
      { id: 1, title: 'New low task', status: 'pending', created_at: '2026-12-24 10:00:00', updated_at: '2026-12-24 10:00:00' },
      { id: 2, title: 'Finished report', status: 'completed', created_at: '2026-12-23 09:00:00', updated_at: '2026-12-24 09:30:00', completed_at: '2026-12-24 09:30:00' },
    ],
    habitLogs: [
      { id: 5, habit_id: 11, name: 'Hydrate', log_date: TODAY, created_at: '2026-12-24 10:05:00' },
    ],
    events: [
      { id: 8, title: 'Dentist', created_at: '2026-12-24 08:00:00', updated_at: '2026-12-24 08:00:00' },
    ],
  });

  assert.equal(result[0].title, 'Hydrate');
  assert.equal(result[0].action, 'completed');
  assert.equal(result[1].title, 'New low task');
  assert.equal(result[1].action, 'created');
  assert.equal(result[2].title, 'Finished report');
  assert.equal(result[2].action, 'completed');
  assert.equal(result[3].title, 'Dentist');
});

test('buildUpcoming and buildTodaysFocus deduplicate items across sources', () => {
  const upcoming = buildUpcoming({
    today: TODAY,
    calendarItems: [
      { id: 'exam:5:2026-12-28', kind: 'exam', source_id: '5', title: 'Physics', occurrence_date: '2026-12-28', status: 'scheduled', priority: 'high' },
      { id: 'task:1:2026-12-24', kind: 'task', source_id: '1', title: 'Due today', occurrence_date: TODAY, status: 'todo', priority: 'high' },
      { id: 'event:2:2026-12-26', kind: 'event', source_id: '2', title: 'Cancelled', occurrence_date: '2026-12-26', starts_at: '2027-01-01T10:00:00.000Z', status: 'cancelled' },
    ],
    exams: [
      { id: 5, title: 'Physics', exam_date: '2026-12-28', priority: 'high' },
    ],
    goals: [
      { id: 7, title: 'Q1 Goal', status: 'active', priority: 'medium', deadline: '2026-12-29', archived_at: null },
    ],
  });

  assert.deepEqual(upcoming.map((i) => i.key), ['exam:5', 'goal:7']);

  const focus = buildTodaysFocus({
    plannerSuggestions: [{ task_id: '1', title: 'Write spec', priority: 'high', start_time: '09:00', end_time: '10:00' }],
    importantToday: [
      { key: 'task:1', kind: 'task', id: '1', title: 'Write spec', priority: 'high', due_today: true, link: '/tasks' },
      { key: 'task:2', kind: 'task', id: '2', title: 'Review PR', priority: 'medium', due_today: true, link: '/tasks' },
    ],
    needsAttention: [
      { key: 'habit:3', kind: 'habit', id: '3', title: 'Read', priority: 'high', reason: 'Missed yesterday', link: '/habits' },
    ],
  });

  assert.deepEqual(focus.map((i) => i.key), ['task:1', 'task:2', 'habit:3']);
});

test('computeDailyProgressMetrics normalizes active domains and applies bounded overdue/missed penalties', () => {
  const full = computeDailyProgressMetrics({
    tasks_planned: 4,
    tasks_completed: 4,
    tasks_overdue: 0,
    habits_scheduled: 2,
    habits_completed: 2,
    habits_missed: 0,
    focus_planned_seconds: 3600,
    focus_actual_seconds: 3600,
  });
  assert.equal(full.daily_progress_percent, 100);
  assert.equal(full.productivity_score, 100);

  const partialWithOverdue = computeDailyProgressMetrics({
    tasks_planned: 4,
    tasks_completed: 2,
    tasks_overdue: 2,
    habits_scheduled: 0,
    habits_completed: 0,
    habits_missed: 0,
    focus_planned_seconds: 0,
    focus_actual_seconds: 0,
  });
  assert.equal(partialWithOverdue.daily_progress_percent, 50);
  assert.equal(partialWithOverdue.productivity_score, 44); // 50 - (2 * 3)
});

test('summarizeSnapshotSeries computes completed vs planned and consistency accurately from persisted snapshots', () => {
  const summary = summarizeSnapshotSeries([
    {
      date: '2026-12-22',
      tasks_planned: 2,
      tasks_completed: 2,
      habits_scheduled: 2,
      habits_completed: 2,
      focus_planned_seconds: 3600,
      focus_actual_seconds: 3600,
      focus_sessions_completed: 2,
      study_planned_minutes: 0,
      study_actual_seconds: 0,
      daily_progress_percent: 100,
      productivity_score: 100,
    },
    {
      date: '2026-12-23',
      tasks_planned: 4,
      tasks_completed: 2,
      habits_scheduled: 2,
      habits_completed: 1,
      focus_planned_seconds: 3600,
      focus_actual_seconds: 1800,
      focus_sessions_completed: 1,
      study_planned_minutes: 30,
      study_actual_seconds: 900,
      daily_progress_percent: 50,
      productivity_score: 48,
    },
  ]);

  assert.equal(summary.days_active, 2);
  assert.equal(summary.tasks_planned, 6);
  assert.equal(summary.tasks_completed, 4);
  assert.equal(summary.habits_scheduled, 4);
  assert.equal(summary.habits_completed, 3);
  assert.equal(summary.habit_consistency_percent, 75);
  assert.equal(summary.avg_progress_percent, 75);
  assert.equal(summary.avg_score, 74);
  assert.equal(summary.focus_sessions_completed, 3);
});
