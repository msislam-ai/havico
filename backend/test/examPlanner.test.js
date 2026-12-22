import assert from 'node:assert/strict';
import test from 'node:test';
import examsRouter from '../src/routes/exams.js';
import { requireAuth } from '../src/middleware/auth.js';
import {
  assertExamStudyPlan,
  daysUntilExam,
  examProgress,
  examReminderDueAt,
  validateExamMarks,
} from '../src/services/examPlanner.js';

test('Exam routes require Firebase authentication', () => {
  assert.equal(examsRouter.stack[0].handle, requireAuth);
});

test('exam countdown uses local calendar dates across month and year boundaries', () => {
  assert.equal(daysUntilExam('2027-01-01', '2026-12-31'), 1);
  assert.equal(daysUntilExam('2026-03-08', '2026-03-08'), 0);
  assert.equal(daysUntilExam('2026-03-07', '2026-03-08'), -1);
  assert.throws(() => daysUntilExam('2026-02-31', '2026-03-01'), /Invalid exam date/);
});

test('exam preparation uses checklist completion and has a preparation fallback', () => {
  assert.deepEqual(
    examProgress([{ status: 'done' }, { status: 'in_progress' }], [{ checked_at: null }, { checked_at: '2026-01-01 00:00:00' }], 'ready'),
    {
      syllabus_total: 2,
      syllabus_completed: 1,
      syllabus_percent: 50,
      revision_total: 2,
      revision_completed: 1,
      total: 4,
      completed: 2,
      progress_percent: 50,
    }
  );
  assert.equal(examProgress([], [], 'in_progress').progress_percent, 50);
  assert.equal(examProgress([], [], 'ready').progress_percent, 100);
});

test('exam reminder offsets use the authenticated user timezone and calendar date', () => {
  assert.equal(
    examReminderDueAt({ exam_date: '2026-06-01', exam_time: '09:00', remind_days_before: 3 }, 'Asia/Dhaka'),
    '2026-05-29 03:00:00'
  );
  assert.equal(
    examReminderDueAt({ exam_date: '2026-06-01', exam_time: null, remind_days_before: 0 }, 'Asia/Dhaka'),
    '2026-05-31 18:00:00'
  );
});

test('exam mark validation preserves decimal precision and validates ranges', () => {
  assert.equal(validateExamMarks('87.50', '100.00'), true);
  assert.equal(validateExamMarks('999999.92', '999999.93'), true);
  assert.equal(validateExamMarks('10.01', '10.00'), false);
  assert.equal(validateExamMarks('10', null), false);
  assert.equal(validateExamMarks(null, null), true);
  assert.equal(validateExamMarks('1.001', '2'), false);
});

test('exam-linked study plans enforce ownership, subject matching and exam date', async () => {
  const executor = {
    async execute(_sql, params) {
      return [params[1] === 11 ? [{ id: 8, subject_id: 4, exam_date: '2026-06-01' }] : []];
    },
  };
  await assertExamStudyPlan(executor, 11, 4, 8, '2026-05-31');
  await assert.rejects(assertExamStudyPlan(executor, 12, 4, 8, '2026-05-31'), (error) => error.status === 404);
  await assert.rejects(assertExamStudyPlan(executor, 11, 5, 8), (error) => error.status === 400);
  await assert.rejects(assertExamStudyPlan(executor, 11, 4, 8, '2026-06-02'), (error) => error.status === 400);
});
