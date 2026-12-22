import assert from 'node:assert/strict';
import test from 'node:test';
import focusSessionsRouter from '../src/routes/focusSessions.js';
import studyRouter from '../src/routes/study.js';
import { requireAuth } from '../src/middleware/auth.js';
import { localDateUtcBounds } from '../src/services/focusTimer.js';
import { loadOwnedSubject, loadOwnedTopic, studyPeriods, topicProgressStatus } from '../src/services/study.js';
import { WIDGET_KEYS, defaultWidgetRows } from '../src/services/widgetPresets.js';

test('Study and Focus Timer routes enforce Firebase authentication', () => {
  assert.equal(studyRouter.stack[0].handle, requireAuth);
  assert.equal(focusSessionsRouter.stack[0].handle, requireAuth);
});

test('study date periods use local calendar boundaries across daylight-saving changes', () => {
  const day = localDateUtcBounds('2026-03-08', 'America/New_York');
  assert.equal((Date.parse(`${day.end}Z`) - Date.parse(`${day.start}Z`)) / 3600000, 23);

  const periods = studyPeriods('America/New_York', 1, new Date('2026-03-11T16:00:00.000Z'));
  assert.equal(periods.today.date, '2026-03-11');
  assert.equal(periods.week.startDate, '2026-03-09');
  assert.equal(periods.week.endDate, '2026-03-16');
  assert.equal(periods.month.startDate, '2026-03-01');
  assert.equal(periods.month.endDate, '2026-04-01');
});

test('topic progress maps to the existing status values', () => {
  assert.equal(topicProgressStatus(0), 'not_started');
  assert.equal(topicProgressStatus(100), 'done');
  assert.equal(topicProgressStatus(42), 'in_progress');
});

test('subject and topic lookups require authenticated ownership and matching subject', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM study_subjects')) {
        return [params[1] === 31 ? [{ id: 8, user_id: 31, archived: 0 }] : []];
      }
      if (sql.includes('FROM study_topics')) {
        return [params[1] === 31 && params[2] === 8 ? [{ id: 4, user_id: 31, subject_id: 8 }] : []];
      }
      return [[]];
    },
  };

  assert.equal((await loadOwnedSubject(executor, 31, 8, true)).id, 8);
  assert.deepEqual(statements[0].params, [8, 31]);
  await assert.rejects(loadOwnedSubject(executor, 32, 8), (error) => error.status === 404);
  assert.equal((await loadOwnedTopic(executor, 31, 4, 8)).subject_id, 8);
  assert.deepEqual(statements.at(-1).params, [4, 31, 8]);
  await assert.rejects(loadOwnedTopic(executor, 31, 4, 9), (error) => error.status === 404);
});

test('study widget is offered to existing users and enabled by default for students', () => {
  assert.ok(WIDGET_KEYS.includes('study'));
  assert.ok(defaultWidgetRows('student').some((widget) => widget.widget_key === 'study' && widget.visible === 1));
});
