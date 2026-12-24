import { taskPriorityScore } from '../routes/tasks.js';
import { addDays, localDateInZone } from './habits.js';

const PRIORITY_WEIGHT = { urgent: 40, high: 28, medium: 16, low: 6 };

function dayDiff(fromDate, toDate) {
  const from = Date.parse(`${String(fromDate).slice(0, 10)}T00:00:00.000Z`);
  const to = Date.parse(`${String(toDate).slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86400000);
}

function toIsoTimestamp(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value);
  if (str.includes('T')) return str.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(str) ? str : `${str}Z`;
  return `${str.replace(' ', 'T')}Z`;
}

function datePart(value) {
  if (!value) return null;
  return String(value).slice(0, 10);
}

function normalizeTaskStatus(status) {
  return status === 'todo' ? 'pending' : status;
}

function goalImportanceBoost(item, activeProjectDeadlines, activeGoalPriorities) {
  let boost = 0;
  if (item.project_id != null) {
    const projectInfo = activeProjectDeadlines?.get(String(item.project_id));
    if (projectInfo) {
      if (projectInfo.priority === 'urgent') boost += 14;
      else if (projectInfo.priority === 'high') boost += 9;
      else if (projectInfo.priority === 'medium') boost += 4;
      if (projectInfo.overdue) boost += 10;
    }
  }
  if (item.category && activeGoalPriorities?.has(String(item.category).toLowerCase())) {
    boost += Math.min(12, activeGoalPriorities.get(String(item.category).toLowerCase()));
  }
  return boost;
}

/**
 * Ranks active commitments for "Important Today":
 * - Overdue incomplete tasks
 * - Tasks due today (with priority + in-progress momentum + project/goal importance)
 * - Urgent/high tasks due within the next 2 days
 * - Exams occurring today or tomorrow
 * Excludes completed items and never boosts a newly created low-priority item to #1.
 */
export function buildImportantToday({
  tasks = [],
  exams = [],
  projects = [],
  goals = [],
  today,
  limit = 6,
}) {
  const activeProjectDeadlines = new Map();
  for (const p of projects) {
    if (p.status === 'completed' || p.status === 'archived') continue;
    const deadline = datePart(p.deadline);
    activeProjectDeadlines.set(String(p.id), {
      priority: p.priority || 'medium',
      overdue: Boolean(deadline && deadline < today),
      deadline,
    });
  }

  const activeGoalPriorities = new Map();
  for (const g of goals) {
    if (g.status !== 'active' || g.archived_at) continue;
    if (!g.category) continue;
    const key = String(g.category).toLowerCase();
    const score = g.priority === 'urgent' ? 12 : g.priority === 'high' ? 8 : g.priority === 'medium' ? 4 : 1;
    activeGoalPriorities.set(key, Math.max(activeGoalPriorities.get(key) || 0, score));
  }

  const candidates = [];
  const seen = new Set();

  for (const task of tasks) {
    const status = normalizeTaskStatus(task.status);
    if (status === 'completed') continue;
    const key = `task:${task.id}`;
    if (seen.has(key)) continue;

    const due = datePart(task.due_date);
    const isOverdue = Boolean(due && due < today);
    const isDueToday = due === today;
    const daysUntil = due ? dayDiff(today, due) : null;
    const isUrgentSoon = !isOverdue && !isDueToday && daysUntil !== null && daysUntil >= 1 && daysUntil <= 2 && (task.priority === 'urgent' || task.priority === 'high');
    const isUrgentUnscheduled = !due && task.priority === 'urgent';

    if (!isOverdue && !isDueToday && !isUrgentSoon && !isUrgentUnscheduled) continue;

    seen.add(key);
    let score = taskPriorityScore({ ...task, status }, today) + goalImportanceBoost(task, activeProjectDeadlines, activeGoalPriorities);
    if (isUrgentSoon) score += daysUntil === 1 ? 12 : 6;

    candidates.push({
      key,
      kind: 'task',
      id: String(task.id),
      title: task.title,
      status,
      priority: task.priority || 'medium',
      due_date: due,
      project_id: task.project_id == null ? null : String(task.project_id),
      project_name: task.project_name || null,
      category: task.category || null,
      overdue: isOverdue,
      due_today: isDueToday,
      score,
      link: '/tasks',
    });
  }

  for (const exam of exams) {
    const examDate = datePart(exam.exam_date);
    if (!examDate) continue;
    const daysUntil = dayDiff(today, examDate);
    if (daysUntil < 0 || daysUntil > 1) continue;
    const key = `exam:${exam.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const priorityScore = PRIORITY_WEIGHT[exam.priority] || 16;
    const score = (daysUntil === 0 ? 105 : 72) + priorityScore;
    candidates.push({
      key,
      kind: 'exam',
      id: String(exam.id),
      title: exam.title,
      status: exam.preparation || 'not_started',
      priority: exam.priority || 'high',
      due_date: examDate,
      exam_time: exam.exam_time || null,
      subject_name: exam.subject_name || null,
      overdue: false,
      due_today: daysUntil === 0,
      days_remaining: daysUntil,
      score,
      link: `/exams/${exam.id}`,
    });
  }

  return candidates
    .sort((a, b) =>
      b.score - a.score
      || (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31')
      || Number(a.id) - Number(b.id)
    )
    .slice(0, limit);
}

/**
 * Combines overdue tasks, missed/at-risk habits, overdue goals/projects, and imminent exams
 * into a single prioritized, deduplicated "Needs Attention" list.
 */
export function buildNeedsAttention({
  overdueTasks = [],
  habitsToday = [],
  overdueGoals = [],
  overdueProjects = [],
  upcomingExams = [],
  today,
  limit = 10,
}) {
  const items = [];
  const seen = new Set();

  for (const task of overdueTasks) {
    const status = normalizeTaskStatus(task.status);
    if (status === 'completed') continue;
    const key = `task:${task.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const due = datePart(task.due_date);
    const daysOverdue = due ? Math.max(1, dayDiff(due, today)) : 1;
    items.push({
      key,
      kind: 'task',
      id: String(task.id),
      title: task.title,
      reason: daysOverdue === 1 ? '1d overdue' : `${daysOverdue}d overdue`,
      date: due,
      priority: task.priority || 'medium',
      status,
      urgency_score: 90 + Math.min(20, daysOverdue * 2) + (PRIORITY_WEIGHT[task.priority] || 10),
      link: '/tasks',
    });
  }

  for (const habit of habitsToday) {
    if (habit.completed) continue;
    if (!habit.missed_yesterday && !habit.missed_last_scheduled && !habit.at_risk) continue;
    const key = `habit:${habit.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const missedHard = Boolean(habit.missed_yesterday || habit.missed_last_scheduled);
    items.push({
      key,
      kind: 'habit',
      id: String(habit.id),
      title: habit.name,
      reason: habit.missed_yesterday ? 'Missed yesterday' : missedHard ? 'Missed last' : 'At risk',
      date: habit.missed_last_date || today,
      priority: missedHard ? 'high' : 'medium',
      status: 'pending',
      missed_count_7d: Number(habit.missed_count_7d || 0),
      urgency_score: (missedHard ? 88 : 74) + Math.min(12, Number(habit.missed_count_7d || 0) * 3),
      link: '/habits',
    });
  }

  for (const goal of overdueGoals) {
    if (goal.status === 'completed' || goal.archived_at) continue;
    const key = `goal:${goal.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const deadline = datePart(goal.deadline);
    const daysOverdue = deadline ? Math.max(1, dayDiff(deadline, today)) : 1;
    items.push({
      key,
      kind: 'goal',
      id: String(goal.id),
      title: goal.title,
      reason: 'Overdue goal',
      date: deadline,
      priority: goal.priority || 'medium',
      status: goal.status,
      urgency_score: 82 + Math.min(15, daysOverdue) + Math.round((PRIORITY_WEIGHT[goal.priority] || 10) * 0.6),
      link: `/goals/${goal.id}`,
    });
  }

  for (const project of overdueProjects) {
    if (project.status === 'completed' || project.status === 'archived') continue;
    const key = `project:${project.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const deadline = datePart(project.deadline);
    const daysOverdue = deadline ? Math.max(1, dayDiff(deadline, today)) : 1;
    items.push({
      key,
      kind: 'project',
      id: String(project.id),
      title: project.name,
      reason: 'Overdue project',
      date: deadline,
      priority: project.priority || 'medium',
      status: project.status,
      urgency_score: 80 + Math.min(15, daysOverdue) + Math.round((PRIORITY_WEIGHT[project.priority] || 10) * 0.6),
      link: `/projects/${project.id}`,
    });
  }

  for (const exam of upcomingExams) {
    const examDate = datePart(exam.exam_date);
    if (!examDate) continue;
    const daysUntil = dayDiff(today, examDate);
    if (daysUntil < 0 || daysUntil > 3) continue;
    const key = `exam:${exam.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      kind: 'exam',
      id: String(exam.id),
      title: exam.title,
      reason: daysUntil === 0 ? 'Exam today' : daysUntil === 1 ? 'Exam tomorrow' : `Exam in ${daysUntil}d`,
      date: examDate,
      priority: exam.priority || 'high',
      status: exam.preparation || 'not_started',
      urgency_score: (daysUntil === 0 ? 120 : daysUntil === 1 ? 96 : 72) + Math.round((PRIORITY_WEIGHT[exam.priority] || 16) * 0.5),
      link: `/exams/${exam.id}`,
    });
  }

  return items
    .sort((a, b) =>
      b.urgency_score - a.urgency_score
      || (a.date || '9999-12-31').localeCompare(b.date || '9999-12-31')
      || Number(a.id) - Number(b.id)
    )
    .slice(0, limit);
}

/**
 * Unified cross-domain activity stream across tasks, habit check-ins, goals, projects, events, and exams.
 * Newly created low-priority items show up here immediately without becoming #1 in Important Today.
 */
export function buildRecentActivity({
  tasks = [],
  habitLogs = [],
  goals = [],
  projects = [],
  events = [],
  exams = [],
  limit = 10,
}) {
  const entries = [];

  for (const task of tasks) {
    const status = normalizeTaskStatus(task.status);
    const created = toIsoTimestamp(task.created_at);
    const updated = toIsoTimestamp(task.updated_at);
    const completed = toIsoTimestamp(task.completed_at);
    const timestamp = status === 'completed' && completed ? completed : (updated || created);
    const action = status === 'completed'
      ? 'completed'
      : created && updated && created === updated
        ? 'created'
        : 'updated';
    entries.push({
      key: `task:${task.id}`,
      kind: 'task',
      id: String(task.id),
      title: task.title,
      action,
      status,
      done: status === 'completed',
      timestamp,
      link: '/tasks',
    });
  }

  for (const log of habitLogs) {
    entries.push({
      key: `habit_log:${log.id}`,
      kind: 'habit',
      id: String(log.habit_id),
      title: log.name,
      action: 'completed',
      status: 'completed',
      done: true,
      timestamp: toIsoTimestamp(log.created_at) || `${datePart(log.log_date)}T12:00:00.000Z`,
      link: '/habits',
    });
  }

  for (const goal of goals) {
    const created = toIsoTimestamp(goal.created_at);
    const updated = toIsoTimestamp(goal.updated_at);
    const completed = toIsoTimestamp(goal.completed_at);
    const timestamp = goal.status === 'completed' && completed ? completed : (updated || created);
    const action = goal.status === 'completed'
      ? 'completed'
      : created && updated && created === updated
        ? 'created'
        : 'updated';
    entries.push({
      key: `goal:${goal.id}`,
      kind: 'goal',
      id: String(goal.id),
      title: goal.title,
      action,
      status: goal.status,
      done: goal.status === 'completed',
      timestamp,
      link: `/goals/${goal.id}`,
    });
  }

  for (const project of projects) {
    const created = toIsoTimestamp(project.created_at);
    const updated = toIsoTimestamp(project.updated_at);
    const timestamp = updated || created;
    const action = project.status === 'completed'
      ? 'completed'
      : created && updated && created === updated
        ? 'created'
        : 'updated';
    entries.push({
      key: `project:${project.id}`,
      kind: 'project',
      id: String(project.id),
      title: project.name,
      action,
      status: project.status,
      done: project.status === 'completed',
      timestamp,
      link: `/projects/${project.id}`,
    });
  }

  for (const event of events) {
    const created = toIsoTimestamp(event.created_at);
    const updated = toIsoTimestamp(event.updated_at);
    entries.push({
      key: `event:${event.id}`,
      kind: 'event',
      id: String(event.id),
      title: event.title,
      action: created && updated && created === updated ? 'created' : 'updated',
      status: 'scheduled',
      done: false,
      timestamp: updated || created,
      link: '/calendar',
    });
  }

  for (const exam of exams) {
    const created = toIsoTimestamp(exam.created_at);
    const updated = toIsoTimestamp(exam.updated_at);
    entries.push({
      key: `exam:${exam.id}`,
      kind: 'exam',
      id: String(exam.id),
      title: exam.title,
      action: created && updated && created === updated ? 'created' : 'updated',
      status: exam.preparation || 'scheduled',
      done: false,
      timestamp: updated || created,
      link: `/exams/${exam.id}`,
    });
  }

  return entries
    .filter((entry) => Boolean(entry.timestamp))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) || b.key.localeCompare(a.key))
    .slice(0, limit);
}

/**
 * Deduplicated future events, exams, and deadlines sorted chronologically.
 */
export function buildUpcoming({
  calendarItems = [],
  goals = [],
  projects = [],
  exams = [],
  today,
  daysAhead = 30,
  limit = 10,
}) {
  const maxDate = addDays(today, daysAhead);
  const now = Date.now();
  const seen = new Set();
  const items = [];

  for (const item of calendarItems) {
    if (item.status === 'cancelled' || item.status === 'skipped' || item.status === 'completed') continue;
    if (item.kind === 'task' && item.occurrence_date === today) continue; // handled in Important Today
    const occurrenceDate = datePart(item.occurrence_date);
    if (!occurrenceDate || occurrenceDate < today || occurrenceDate > maxDate) continue;
    if (['event', 'routine'].includes(item.kind) && Date.parse(item.starts_at) < now) continue;

    const dedupeKey = item.kind === 'exam'
      ? `exam:${item.source_id}`
      : item.kind === 'task'
        ? `task:${item.source_id}`
        : `${item.kind}:${item.source_id || item.id}:${occurrenceDate}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    items.push({
      key: dedupeKey,
      kind: item.kind,
      id: String(item.source_id || item.id),
      title: item.title,
      date: occurrenceDate,
      starts_at: item.starts_at || null,
      all_day: Boolean(item.all_day),
      color: item.color || null,
      priority: item.priority || 'medium',
      link: item.kind === 'exam' ? `/exams/${item.source_id}` : item.kind === 'task' ? '/tasks' : '/calendar',
    });
  }

  for (const exam of exams) {
    const examDate = datePart(exam.exam_date);
    if (!examDate || examDate < today || examDate > maxDate) continue;
    const key = `exam:${exam.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      kind: 'exam',
      id: String(exam.id),
      title: exam.title,
      date: examDate,
      starts_at: null,
      all_day: !exam.exam_time,
      color: exam.subject_color || null,
      priority: exam.priority || 'high',
      link: `/exams/${exam.id}`,
    });
  }

  for (const goal of goals) {
    if (goal.status !== 'active' || goal.archived_at) continue;
    const deadline = datePart(goal.deadline);
    if (!deadline || deadline <= today || deadline > maxDate) continue;
    const key = `goal:${goal.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      kind: 'goal',
      id: String(goal.id),
      title: goal.title,
      date: deadline,
      starts_at: null,
      all_day: true,
      color: null,
      priority: goal.priority || 'medium',
      link: `/goals/${goal.id}`,
    });
  }

  for (const project of projects) {
    if (project.status === 'completed' || project.status === 'archived') continue;
    const deadline = datePart(project.deadline);
    if (!deadline || deadline <= today || deadline > maxDate) continue;
    const key = `project:${project.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      kind: 'project',
      id: String(project.id),
      title: project.name,
      date: deadline,
      starts_at: null,
      all_day: true,
      color: project.color || null,
      priority: project.priority || 'medium',
      link: `/projects/${project.id}`,
    });
  }

  return items
    .sort((a, b) =>
      a.date.localeCompare(b.date)
      || (PRIORITY_WEIGHT[b.priority] || 16) - (PRIORITY_WEIGHT[a.priority] || 16)
      || Number(a.id || 0) - Number(b.id || 0)
    )
    .slice(0, limit);
}

/**
 * Recommended actionable items for "Today's Focus" without duplicating identical records.
 */
export function buildTodaysFocus({
  importantToday = [],
  needsAttention = [],
  plannerSuggestions = [],
  limit = 5,
}) {
  const seen = new Set();
  const focus = [];

  // Prefer time-blocked planner suggestions first so users know when to work.
  for (const suggestion of plannerSuggestions) {
    const key = `task:${suggestion.task_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    focus.push({
      key,
      kind: 'task',
      id: String(suggestion.task_id),
      title: suggestion.title,
      priority: suggestion.priority || 'medium',
      start_time: suggestion.start_time,
      end_time: suggestion.end_time,
      reason: `${suggestion.start_time}–${suggestion.end_time}`,
      link: '/planner',
    });
    if (focus.length >= limit) return focus;
  }

  for (const item of importantToday) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    focus.push({
      key: item.key,
      kind: item.kind,
      id: item.id,
      title: item.title,
      priority: item.priority,
      reason: item.overdue ? 'Overdue' : item.due_today ? 'Due today' : item.priority,
      link: item.link,
    });
    if (focus.length >= limit) return focus;
  }

  for (const item of needsAttention) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    focus.push({
      key: item.key,
      kind: item.kind,
      id: item.id,
      title: item.title,
      priority: item.priority,
      reason: item.reason,
      link: item.link,
    });
    if (focus.length >= limit) return focus;
  }

  return focus;
}

export function getTodayForUser(timeZone) {
  return localDateInZone(new Date(), timeZone || 'UTC');
}
