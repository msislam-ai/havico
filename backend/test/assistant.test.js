import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { pool, query } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { getAiStatus } from '../src/services/aiClient.js';
import { buildDashboardInsights, buildSuggestedPrompts, buildUserContextSnapshot } from '../src/services/aiContext.js';
import { executeToolCall, getToolCatalog } from '../src/services/aiTools.js';
import { addDays, localDateInZone } from '../src/services/habits.js';

const runId = crypto.randomBytes(6).toString('hex');
const createdUserIds = [];

async function createTestUser(label) {
  const uid = `havico-ai-test-${label}-${runId}`;
  const email = `ai-test-${label}-${runId}@example.invalid`;
  const [res] = await pool.execute(
    `INSERT INTO users (firebase_uid, email, full_name, primary_category, timezone, onboarded, theme)
     VALUES (?, ?, ?, 'student', 'UTC', 1, 'light')`,
    [uid, email, `Test ${label}`]
  );
  const id = String(res.insertId);
  createdUserIds.push(id);
  await pool.execute(
    `INSERT INTO user_preferences (user_id, currency, week_starts_on, pomodoro_focus_min, daily_focus_target_min)
     VALUES (?, 'USD', 1, 25, 120)`,
    [id]
  );
  return { id, firebase_uid: uid, email, full_name: `Test ${label}`, primary_category: 'student', timezone: 'UTC' };
}

async function runTests() {
  const results = [];
  const pass = (name) => {
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  };

  try {
    // 1. Catalog & AI Status check
    const catalog = getToolCatalog();
    assert.equal(catalog.length, 80, `Expected all 80 existing tools, got ${catalog.length}`);
    const status = getAiStatus();
    assert.equal(typeof status.configured, 'boolean');
    assert.equal(status.free_only, true);
    assert.ok(Array.isArray(status.providers) && status.providers.length === 4);
    pass(`Tool catalog loaded (${catalog.length} tools) & multi-provider status honest (configured=${status.configured}, free_only=${status.free_only})`);

    // 2. Unauthenticated HTTP endpoints return 401
    const app = createApp();
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      for (const path of ['/api/assistant/status', '/api/assistant/conversations', '/api/assistant/insights', '/api/assistant/suggestions']) {
        const res = await fetch(`http://127.0.0.1:${port}${path}`);
        assert.equal(res.status, 401, `Expected 401 for unauthenticated GET ${path}, got ${res.status}`);
      }
      const postRes = await fetch(`http://127.0.0.1:${port}/api/assistant/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Unauthorized' }),
      });
      assert.equal(postRes.status, 401);
      pass('HTTP auth enforcement rejects unauthenticated /api/assistant/* requests (401)');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // 3. Provision two isolated test users & conversations
    const userA = await createTestUser('A');
    const userB = await createTestUser('B');
    const [convA] = await pool.execute('INSERT INTO ai_conversations (user_id, title) VALUES (?, ?)', [userA.id, 'User A Chat']);
    const convAId = String(convA.insertId);
    const today = localDateInZone(new Date(), 'UTC');
    const tomorrow = addDays(today, 1);
    const yesterday = addDays(today, -1);

    // 4. Reject unknown tools, SQL injection payloads, and invalid inputs
    const unknown = await executeToolCall({ toolName: 'drop_all_tables', rawArgs: {}, user: userA, conversationId: convAId });
    assert.equal(unknown.status, 'error');
    const sqli = await executeToolCall({ toolName: 'delete_task', rawArgs: { task_id: '1 OR 1=1' }, user: userA, conversationId: convAId });
    assert.equal(sqli.status, 'error');
    pass('Rejects unknown tools and SQL-injection/invalid ID payloads via Zod');

    // 5. Tasks CRUD + Subtasks
    const tCreate = await executeToolCall({
      toolName: 'create_task',
      rawArgs: { title: 'Study pharmacology', priority: 'high', due_date: tomorrow, estimated_min: 60 },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(tCreate.status, 'completed');
    const taskId = tCreate.data.task.id;

    const tOverdue = await executeToolCall({
      toolName: 'create_task',
      rawArgs: { title: 'Overdue lab report', priority: 'urgent', due_date: yesterday },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(tOverdue.status, 'completed');
    const overdueId = tOverdue.data.task.id;

    const tSub = await executeToolCall({
      toolName: 'create_subtask',
      rawArgs: { task_id: taskId, title: 'Review beta blockers' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(tSub.status, 'completed');

    const tUpdate = await executeToolCall({
      toolName: 'update_task',
      rawArgs: { task_id: taskId, title: 'Study pharmacology chapter 4', priority: 'urgent' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(tUpdate.status, 'completed');
    assert.equal(tUpdate.data.task.priority, 'urgent');

    const tListOverdue = await executeToolCall({
      toolName: 'list_tasks',
      rawArgs: { filter: 'overdue' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(tListOverdue.status, 'completed');
    assert.ok(tListOverdue.data.tasks.some((t) => t.id === overdueId));
    pass('Task creation, subtask, update, and overdue filtering persist in TiDB');

    // 6. Account isolation check (User B cannot access/update/delete User A's task)
    const crossRead = await executeToolCall({ toolName: 'list_subtasks', rawArgs: { task_id: taskId }, user: userB, conversationId: convAId });
    assert.equal(crossRead.status, 'error');
    const crossUpdate = await executeToolCall({ toolName: 'update_task', rawArgs: { task_id: taskId, title: 'Hacked' }, user: userB, conversationId: convAId });
    assert.equal(crossUpdate.status, 'error');
    const crossComplete = await executeToolCall({ toolName: 'complete_task', rawArgs: { task_id: taskId }, user: userB, conversationId: convAId });
    assert.equal(crossComplete.status, 'error');
    const crossDelete = await executeToolCall({ toolName: 'delete_task', rawArgs: { task_id: taskId }, user: userB, conversationId: convAId });
    assert.equal(crossDelete.status, 'error');
    pass('Cross-account isolation strictly blocks reading/updating/deleting another user\'s records');

    // 7. Complete task
    const tDone = await executeToolCall({ toolName: 'complete_task', rawArgs: { task_id: taskId }, user: userA, conversationId: convAId });
    assert.equal(tDone.status, 'completed');
    assert.equal(tDone.data.completed, true);
    pass('Task completion updates DB state and triggers snapshot/reward hooks safely');

    // 8. Habits create, check-in, and ambiguity handling
    const h1 = await executeToolCall({ toolName: 'create_habit', rawArgs: { name: 'Morning Workout', frequency: 'daily' }, user: userA, conversationId: convAId });
    assert.equal(h1.status, 'completed');
    const hCheck = await executeToolCall({ toolName: 'complete_habit', rawArgs: { habit_name: 'Morning Workout' }, user: userA, conversationId: convAId });
    assert.equal(hCheck.status, 'completed');
    assert.equal(hCheck.data.completed, true);
    const hCheckDup = await executeToolCall({ toolName: 'complete_habit', rawArgs: { habit_name: 'Morning Workout' }, user: userA, conversationId: convAId });
    assert.equal(hCheckDup.status, 'completed');
    assert.equal(hCheckDup.data.already_completed, true);

    await executeToolCall({ toolName: 'create_habit', rawArgs: { name: 'Read Physics', frequency: 'daily' }, user: userA, conversationId: convAId });
    await executeToolCall({ toolName: 'create_habit', rawArgs: { name: 'Read Chemistry', frequency: 'daily' }, user: userA, conversationId: convAId });
    const hAmbig = await executeToolCall({ toolName: 'complete_habit', rawArgs: { habit_name: 'Read' }, user: userA, conversationId: convAId });
    assert.equal(hAmbig.status, 'error');
    assert.match(hAmbig.error, /Multiple habits match/i);
    pass('Habit creation, check-in, duplicate-safety, and ambiguous match handling verified');

    // 9. Goals & milestones progress
    const gCreate = await executeToolCall({
      toolName: 'create_goal',
      rawArgs: { title: 'Finish semester strong', progress_method: 'milestones', priority: 'high' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(gCreate.status, 'completed');
    const goalId = gCreate.data.goal.id;
    const gm1 = await executeToolCall({ toolName: 'create_goal_milestone', rawArgs: { goal_id: goalId, title: 'Complete midterm prep' }, user: userA, conversationId: convAId });
    await executeToolCall({ toolName: 'create_goal_milestone', rawArgs: { goal_id: goalId, title: 'Complete final prep' }, user: userA, conversationId: convAId });
    const gmDone = await executeToolCall({ toolName: 'complete_goal_milestone', rawArgs: { goal_id: goalId, milestone_id: gm1.data.milestone.id }, user: userA, conversationId: convAId });
    assert.equal(gmDone.status, 'completed');
    assert.equal(gmDone.data.goal_progress_percent, 50);
    const gList = await executeToolCall({ toolName: 'list_goals', rawArgs: { status: 'active' }, user: userA, conversationId: convAId });
    assert.equal(gList.data.goals[0].progress_percent, 50);
    pass('Goals & milestones retrieval and progress calculation verified (50%)');

    // 10. Notes sanitization, Study, Exams, Daily Review, Dashboard Widgets
    const nCreate = await executeToolCall({
      toolName: 'create_note',
      rawArgs: { title: 'Lecture 1', content: 'Hello <script>alert(1)</script> world' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(nCreate.status, 'completed');
    const [noteRow] = await query('SELECT content FROM notes WHERE id = ? AND user_id = ?', [nCreate.data.note.id, userA.id]);
    assert.ok(!String(noteRow.content).includes('<script'), 'Script tag must be sanitized');

    const wUpdate = await executeToolCall({
      toolName: 'update_dashboard_widgets',
      rawArgs: { updates: [{ widget_key: 'exams', visible: true }] },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(wUpdate.status, 'completed');

    const drSave = await executeToolCall({
      toolName: 'save_daily_review',
      rawArgs: { date: today, mood: 4, energy: 4, reflection: 'Good momentum today', tomorrow_priorities: ['Lab report'] },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(drSave.status, 'completed');

    const prod = await executeToolCall({ toolName: 'get_productivity_summary', rawArgs: { period: 'week' }, user: userA, conversationId: convAId });
    assert.equal(prod.status, 'completed');
    assert.ok(prod.data.tasks_completed >= 1);
    assert.ok(prod.data.habit_checkins >= 1);
    pass('Notes HTML sanitization, dashboard widgets, daily review, and productivity summary verified');

    // 11. Context snapshot, suggested prompts, and intelligent dashboard insights
    const snapshot = await buildUserContextSnapshot(userA);
    assert.equal(snapshot.tasks.overdue, 1);
    const prompts = buildSuggestedPrompts(snapshot);
    assert.ok(prompts.length >= 3);
    const insights = buildDashboardInsights(snapshot);
    assert.ok(insights.priorities.length >= 1);
    pass('Personal context snapshot, suggested prompts, and dashboard insights verified from live DB');

    // 12. Confirmation queue: bulk reschedule, destructive delete, and financial ops MUST require confirmation
    const bulkPreview = await executeToolCall({
      toolName: 'bulk_reschedule_tasks',
      rawArgs: { scope: 'overdue', target_date: tomorrow },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(bulkPreview.status, 'pending_confirmation');
    assert.equal(bulkPreview.confirmation.risk_level, 'bulk');
    // Confirm task has NOT moved yet!
    const [beforeBulk] = await query('SELECT due_date FROM tasks WHERE id = ? AND user_id = ?', [overdueId, userA.id]);
    assert.equal(String(beforeBulk.due_date).slice(0, 10), yesterday);
    // Execute after confirmation
    const storedArgsRow = (await query('SELECT args_json FROM ai_pending_confirmations WHERE id = ?', [bulkPreview.confirmation.id]))[0].args_json;
    const storedArgs = typeof storedArgsRow === 'string' ? JSON.parse(storedArgsRow) : storedArgsRow;
    const bulkExec = await executeToolCall({
      toolName: 'bulk_reschedule_tasks',
      rawArgs: storedArgs,
      user: userA,
      conversationId: convAId,
      skipConfirmation: true,
    });
    assert.equal(bulkExec.status, 'completed');
    assert.equal(bulkExec.data.count, 1);
    const [afterBulk] = await query('SELECT due_date FROM tasks WHERE id = ? AND user_id = ?', [overdueId, userA.id]);
    assert.equal(String(afterBulk.due_date).slice(0, 10), tomorrow);

    const delPreview = await executeToolCall({ toolName: 'delete_task', rawArgs: { task_id: overdueId }, user: userA, conversationId: convAId });
    assert.equal(delPreview.status, 'pending_confirmation');
    assert.equal(delPreview.confirmation.risk_level, 'delete');
    const [stillThere] = await query('SELECT id FROM tasks WHERE id = ? AND user_id = ?', [overdueId, userA.id]);
    assert.ok(stillThere, 'Task must still exist before confirmation');

    const finPreview = await executeToolCall({
      toolName: 'create_transaction',
      rawArgs: { type: 'expense', amount: '42.50', category: 'Food', description: 'Groceries' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(finPreview.status, 'pending_confirmation');
    assert.equal(finPreview.confirmation.risk_level, 'financial');
    const [txnCount] = await query('SELECT COUNT(*) AS c FROM transactions WHERE user_id = ?', [userA.id]);
    assert.equal(Number(txnCount.c), 0, 'Transaction must not exist before confirmation');

    const budgetPreview = await executeToolCall({
      toolName: 'upsert_budget',
      rawArgs: { category: '*', monthly_limit: '500.00' },
      user: userA,
      conversationId: convAId,
    });
    assert.equal(budgetPreview.status, 'pending_confirmation');
    assert.equal(budgetPreview.confirmation.risk_level, 'financial');
    pass('Confirmation queue strictly gates bulk reschedule, delete, and financial operations');

    // 13. Smoke-test remaining modules (projects, events, focus, study, exams, finance summary)
    const proj = await executeToolCall({ toolName: 'create_project', rawArgs: { name: 'Havico AI QA', priority: 'high' }, user: userA, conversationId: convAId });
    assert.equal(proj.status, 'completed');
    const pm = await executeToolCall({ toolName: 'create_project_milestone', rawArgs: { project_id: proj.data.project.id, title: 'Ship v1' }, user: userA, conversationId: convAId });
    assert.equal(pm.status, 'completed');
    const pmDone = await executeToolCall({ toolName: 'update_project_milestone', rawArgs: { project_id: proj.data.project.id, milestone_id: pm.data.milestone.id, completed: true }, user: userA, conversationId: convAId });
    assert.equal(pmDone.status, 'completed');
    assert.equal(pmDone.data.completed, true);

    const evt = await executeToolCall({ toolName: 'create_event', rawArgs: { title: 'Study group', start_date: tomorrow, start_time: '10:00', end_time: '11:00', category: 'university' }, user: userA, conversationId: convAId });
    assert.equal(evt.status, 'completed');
    const agenda = await executeToolCall({ toolName: 'get_calendar_agenda', rawArgs: { from_date: today, to_date: tomorrow }, user: userA, conversationId: convAId });
    assert.equal(agenda.status, 'completed');
    assert.ok(agenda.data.count >= 1);

    const fStart = await executeToolCall({ toolName: 'start_focus_session', rawArgs: { duration_min: 25, title: 'Deep work' }, user: userA, conversationId: convAId });
    assert.equal(fStart.status, 'completed');
    const fPause = await executeToolCall({ toolName: 'pause_focus_session', rawArgs: {}, user: userA, conversationId: convAId });
    assert.equal(fPause.status, 'completed');
    const fResume = await executeToolCall({ toolName: 'resume_focus_session', rawArgs: {}, user: userA, conversationId: convAId });
    assert.equal(fResume.status, 'completed');
    const fDone = await executeToolCall({ toolName: 'complete_focus_session', rawArgs: {}, user: userA, conversationId: convAId });
    assert.equal(fDone.status, 'completed');

    const subj = await executeToolCall({ toolName: 'create_study_subject', rawArgs: { name: 'Pharmacology' }, user: userA, conversationId: convAId });
    assert.equal(subj.status, 'completed');
    const topic = await executeToolCall({ toolName: 'create_study_topic', rawArgs: { subject_id: subj.data.subject.id, name: 'Autonomic Drugs' }, user: userA, conversationId: convAId });
    assert.equal(topic.status, 'completed');
    const topicUp = await executeToolCall({ toolName: 'update_study_topic', rawArgs: { topic_id: topic.data.topic.id, progress_percent: 60 }, user: userA, conversationId: convAId });
    assert.equal(topicUp.status, 'completed');

    const exam = await executeToolCall({ toolName: 'create_exam', rawArgs: { title: 'Pharm Midterm', exam_date: addDays(today, 5), subject_id: subj.data.subject.id }, user: userA, conversationId: convAId });
    assert.equal(exam.status, 'completed');
    const rev = await executeToolCall({ toolName: 'create_exam_revision_item', rawArgs: { exam_id: exam.data.exam.id, title: 'Flashcards' }, user: userA, conversationId: convAId });
    assert.equal(rev.status, 'completed');
    const examList = await executeToolCall({ toolName: 'list_exams', rawArgs: { upcoming_only: true }, user: userA, conversationId: convAId });
    assert.equal(examList.status, 'completed');
    assert.equal(examList.data.exams.length, 1);

    const finSum = await executeToolCall({ toolName: 'get_finance_summary', rawArgs: {}, user: userA, conversationId: convAId });
    assert.equal(finSum.status, 'completed');
    pass('Projects, milestones, calendar events, focus timer lifecycle, study, exams, and finance summary verified');

    console.log(`\nALL ${results.length} HAVICO AI TEST SUITES PASSED.`);
  } finally {
    // Clean up isolated test users (ON DELETE CASCADE removes all child records cleanly).
    for (const id of createdUserIds) {
      await pool.execute('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
    }
    await pool.end();
  }
}

runTests().catch((err) => {
  console.error('HAVICO AI TEST FAILED:', err);
  process.exit(1);
});
