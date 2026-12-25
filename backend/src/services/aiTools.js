import crypto from 'node:crypto';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { loadOwnedTask, rankTasks } from '../routes/tasks.js';
import { loadOwnedProject } from '../routes/projects.js';
import { assertOwnedProject, recordProjectActivity } from './projects.js';
import { calculateGoalProgress, goalSelect, loadOwnedGoal, loadOwnedGoalMilestone } from './goals.js';
import {
  addDays,
  calculateHabitMissedInfo,
  calculateHabitStats,
  createdLocalDate,
  isHabitScheduled,
  localDateInZone,
  rankTodayHabits,
  weekStart,
} from './habits.js';
import { localDateRangeUtc, sqlUtcToEpoch } from './scheduler.js';
import { recordUserActivitySnapshot } from './dashboardHistory.js';
import {
  processGoalCompletionReward,
  processGoalMilestoneReward,
  processHabitCheckInReward,
  processProjectCompletionReward,
  processTaskCompletionReward,
} from './rewards.js';
import { buildImportantToday, buildNeedsAttention, buildTodaysFocus } from './dashboardIntelligence.js';
import { WIDGET_KEYS } from './widgetPresets.js';
import { buildDashboardInsights, buildUserContextSnapshot } from './aiContext.js';
import { EXTRA_TOOLS } from './aiToolsExtra.js';

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid numeric ID');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid YYYY-MM-DD date');
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM 24-hour time');
const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/);

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const TASK_STATUSES = ['pending', 'in_progress', 'completed'];
const GOAL_STATUSES = ['active', 'paused', 'completed'];
const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'archived'];

const toDbTaskStatus = (status) => (status === 'pending' ? 'todo' : status);
const toPublicTaskStatus = (status) => (status === 'todo' ? 'pending' : status);

function cleanDate(val) {
  return val ? String(val).slice(0, 10) : null;
}

function sqlNowUtc() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function addMinutesUtcSql(minutes) {
  return new Date(Date.now() + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
}

async function resolveTaskByIdOrTitle(userId, { task_id, title_query }) {
  if (task_id) return loadOwnedTask(userId, task_id);
  if (!title_query) throw badRequest('Provide task_id or title_query');
  const escaped = title_query.replace(/[\\%_]/g, '\\$&');
  const rows = await query(
    `SELECT id, title, status, priority, due_date, project_id
     FROM tasks WHERE user_id = ? AND title LIKE ?
     ORDER BY status = 'completed', due_date IS NULL, due_date ASC LIMIT 6`,
    [userId, `%${escaped}%`]
  );
  if (rows.length === 0) throw notFound(`No task matching "${title_query}" was found`);
  const exact = rows.filter((r) => r.title.toLowerCase() === title_query.toLowerCase());
  if (exact.length === 1) return loadOwnedTask(userId, String(exact[0].id));
  if (rows.length > 1) {
    throw conflict(
      `Multiple tasks match "${title_query}". Ask the user which one they mean: ${rows.map((r) => `"${r.title}" (ID ${r.id}, ${toPublicTaskStatus(r.status)})`).join(', ')}`
    );
  }
  return loadOwnedTask(userId, String(rows[0].id));
}

async function resolveHabitByIdOrName(userId, { habit_id, habit_name }) {
  if (habit_id) {
    const [row] = await query('SELECT * FROM habits WHERE id = ? AND user_id = ? LIMIT 1', [habit_id, userId]);
    if (!row) throw notFound('Habit not found');
    return row;
  }
  if (!habit_name) throw badRequest('Provide habit_id or habit_name');
  const escaped = habit_name.replace(/[\\%_]/g, '\\$&');
  const rows = await query(
    'SELECT * FROM habits WHERE user_id = ? AND archived = 0 AND name LIKE ? ORDER BY updated_at DESC LIMIT 6',
    [userId, `%${escaped}%`]
  );
  if (rows.length === 0) throw notFound(`No active habit matching "${habit_name}" was found`);
  const exact = rows.filter((r) => r.name.toLowerCase() === habit_name.toLowerCase());
  if (exact.length === 1) return exact[0];
  if (rows.length > 1) {
    throw conflict(
      `Multiple habits match "${habit_name}". Ask the user which one they mean: ${rows.map((r) => `"${r.name}" (ID ${r.id})`).join(', ')}`
    );
  }
  return rows[0];
}

const CORE_TOOLS = [
  // ===================== INSIGHTS & SEARCH =====================
  {
    name: 'get_daily_focus_plan',
    description: 'Analyze today\'s overdue tasks, due-today tasks, habits, upcoming exams, and projects to answer "What should I focus on today?".',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const [prefRows, tasks, exams, projects, goals, habits, habitLogs] = await Promise.all([
        query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]),
        query(
          `SELECT t.id, t.title, t.status, t.priority, t.due_date, t.category, t.project_id, p.name AS project_name
           FROM tasks t LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
           WHERE t.user_id = ? AND t.status <> 'completed'`,
          [user.id]
        ),
        query(
          `SELECT e.id, e.title, e.exam_date, e.exam_time, e.priority, e.preparation, s.name AS subject_name
           FROM exams e LEFT JOIN study_subjects s ON s.id = e.subject_id AND s.user_id = e.user_id
           WHERE e.user_id = ? AND e.exam_date >= ? AND e.exam_date <= ?`,
          [user.id, today, addDays(today, 3)]
        ),
        query("SELECT id, name, status, priority, deadline FROM projects WHERE user_id = ? AND status NOT IN ('completed','archived')", [user.id]),
        query("SELECT id, title, status, priority, category, deadline, archived_at FROM goals WHERE user_id = ? AND status = 'active' AND archived_at IS NULL", [user.id]),
        query('SELECT id, name, frequency, days_of_week, weekly_target, created_at FROM habits WHERE user_id = ? AND archived = 0', [user.id]),
        query('SELECT habit_id, log_date FROM habit_logs WHERE user_id = ? AND log_date >= ? AND log_date <= ?', [user.id, addDays(today, -30), today]),
      ]);
      const weekStartsOn = Number(prefRows[0]?.week_starts_on ?? 6);
      const logsByHabit = new Map();
      for (const l of habitLogs) {
        const k = String(l.habit_id);
        if (!logsByHabit.has(k)) logsByHabit.set(k, []);
        logsByHabit.get(k).push(cleanDate(l.log_date));
      }
      const habitsToday = rankTodayHabits(
        habits
          .map((h) => {
            const pub = {
              id: String(h.id), name: h.name, frequency: h.frequency,
              days_of_week: Number(h.days_of_week || 0), weekly_target: h.weekly_target == null ? null : Number(h.weekly_target),
              created_local_date: createdLocalDate(h.created_at, tz),
            };
            const dates = logsByHabit.get(pub.id) || [];
            const stats = calculateHabitStats(pub, dates, today, weekStartsOn);
            const missed = calculateHabitMissedInfo(pub, dates, today, weekStartsOn);
            return { ...pub, scheduled: h.frequency === 'weekly' || isHabitScheduled(pub, today), completed: dates.includes(today), stats, ...missed };
          })
          .filter((h) => h.scheduled)
      );
      const overdueTasks = tasks.filter((t) => t.due_date && cleanDate(t.due_date) < today);
      const overdueGoals = goals.filter((g) => g.deadline && cleanDate(g.deadline) < today);
      const overdueProjects = projects.filter((p) => p.deadline && cleanDate(p.deadline) < today);

      const importantToday = buildImportantToday({ tasks, exams, projects, goals, today, limit: 6 });
      const needsAttention = buildNeedsAttention({ overdueTasks, habitsToday, overdueGoals, overdueProjects, upcomingExams: exams, today, limit: 8 });
      const focusNow = buildTodaysFocus({ importantToday, needsAttention, limit: 5 });

      return {
        data: {
          today,
          timezone: tz,
          top_focus: focusNow,
          important_today: importantToday,
          needs_attention: needsAttention,
          incomplete_habits_today: habitsToday.filter((h) => !h.completed).map((h) => ({ id: h.id, name: h.name, streak: h.stats?.current_streak || 0, at_risk: h.at_risk })),
        },
        links: [
          { label: 'Open Smart Planner', to: '/planner' },
          { label: 'Open Tasks', to: '/tasks' },
        ],
      };
    },
  },
  {
    name: 'get_productivity_summary',
    description: 'Summarize the user\'s real productivity for a day, week, or month (tasks completed, focus/study time, habit consistency, goal/project progress).',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['day', 'week', 'month'] },
        date: { type: 'string', description: 'Optional anchor date YYYY-MM-DD (defaults to today).' },
      },
    },
    schema: z.object({
      period: z.enum(['day', 'week', 'month']).default('week'),
      date: dateSchema.optional(),
    }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const anchor = args.date || today;
      if (anchor > today) throw badRequest('Choose today or an earlier date');
      const [pref] = await query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]);
      const weekStartsOn = Number(pref?.week_starts_on ?? 6);
      let from;
      let to;
      if (args.period === 'day') {
        from = anchor;
        to = anchor;
      } else if (args.period === 'week') {
        from = weekStart(anchor, weekStartsOn);
        to = addDays(from, 6);
      } else {
        const [y, m] = anchor.split('-').map(Number);
        from = `${anchor.slice(0, 7)}-01`;
        to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      }
      const habitTo = to < today ? to : today;
      const bounds = localDateRangeUtc(from, to, tz);
      const [dueRows, completedRows, focusRows, habits, habitLogs, projectRows, goalRows] = await Promise.all([
        query('SELECT COUNT(*) AS total, SUM(status = \'completed\') AS done FROM tasks WHERE user_id = ? AND due_date >= ? AND due_date <= ?', [user.id, from, to]),
        query("SELECT COUNT(*) AS total FROM tasks WHERE user_id = ? AND status = 'completed' AND completed_at >= ? AND completed_at < ?", [user.id, bounds.start, bounds.end]),
        query(
          `SELECT COALESCE(SUM(actual_seconds), 0) AS focus_s,
                  COALESCE(SUM(CASE WHEN subject_id IS NOT NULL THEN actual_seconds ELSE 0 END), 0) AS study_s,
                  COUNT(*) AS sessions
           FROM focus_sessions
           WHERE user_id = ? AND mode = 'focus' AND status = 'completed' AND started_at >= ? AND started_at < ?`,
          [user.id, bounds.start, bounds.end]
        ),
        query('SELECT id, frequency, days_of_week, weekly_target, created_at FROM habits WHERE user_id = ? AND archived = 0', [user.id]),
        habitTo < from ? Promise.resolve([]) : query(
          `SELECT l.habit_id, l.log_date FROM habit_logs l
           JOIN habits h ON h.id = l.habit_id AND h.user_id = l.user_id AND h.archived = 0
           WHERE l.user_id = ? AND l.log_date >= ? AND l.log_date <= ?`,
          [user.id, from, habitTo]
        ),
        query("SELECT COUNT(*) AS total FROM projects WHERE user_id = ? AND status IN ('planning','active','on_hold')", [user.id]),
        query("SELECT COUNT(*) AS total FROM goals WHERE user_id = ? AND status = 'active' AND archived_at IS NULL", [user.id]),
      ]);
      let habitExpected = 0;
      for (const h of habits) {
        const created = createdLocalDate(h.created_at, tz) || from;
        if (h.frequency === 'weekly') {
          habitExpected += Number(h.weekly_target || 1);
        } else {
          const startD = created > from ? created : from;
          for (let d = startD; d <= habitTo; d = addDays(d, 1)) {
            if (isHabitScheduled(h, d)) habitExpected += 1;
          }
        }
      }
      const habitCompleted = habitLogs.length;
      const tasksDue = Number(dueRows[0]?.total || 0);
      const tasksCompleted = Number(completedRows[0]?.total || 0);
      const tasksCompletedOnTime = Number(dueRows[0]?.done || 0);
      return {
        data: {
          period: args.period,
          from,
          to,
          timezone: tz,
          tasks_due: tasksDue,
          tasks_completed: tasksCompleted,
          tasks_completed_when_due: tasksCompletedOnTime,
          task_completion_rate_percent: tasksDue ? Math.round((tasksCompletedOnTime / tasksDue) * 100) : null,
          focus_minutes: Math.round(Number(focusRows[0]?.focus_s || 0) / 60),
          study_minutes: Math.round(Number(focusRows[0]?.study_s || 0) / 60),
          focus_sessions: Number(focusRows[0]?.sessions || 0),
          habit_checkins: habitCompleted,
          habit_expected: habitExpected,
          habit_consistency_percent: habitExpected ? Math.min(100, Math.round((habitCompleted / habitExpected) * 100)) : null,
          active_projects: Number(projectRows[0]?.total || 0),
          active_goals: Number(goalRows[0]?.total || 0),
        },
        links: [{ label: 'Open Analytics', to: '/productivity' }],
      };
    },
  },
  {
    name: 'get_dashboard_recommendations',
    description: 'Analyze actual user activity and recommend dashboard priorities, insights, and which widgets to show or hide.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const snapshot = await buildUserContextSnapshot(user);
      const insights = buildDashboardInsights(snapshot);
      return {
        data: insights,
        links: [{ label: 'Open Dashboard', to: '/dashboard' }],
      };
    },
  },
  {
    name: 'search_havico',
    description: 'Search across the user\'s tasks, projects, goals, notes, habits, events, exams, and study subjects.',
    parameters: {
      type: 'object',
      properties: { q: { type: 'string', description: 'Search keyword (at least 2 characters).' } },
      required: ['q'],
    },
    schema: z.object({ q: z.string().trim().min(2).max(100) }).strict(),
    async run(args, user) {
      const escaped = args.q.replace(/[\\%_]/g, '\\$&');
      const term = `%${escaped}%`;
      const [tasks, projects, goals, notes, habits, events, exams, subjects] = await Promise.all([
        query('SELECT id, title, due_date, status FROM tasks WHERE user_id = ? AND (title LIKE ? OR description LIKE ?) LIMIT 5', [user.id, term, term]),
        query('SELECT id, name AS title, status, deadline FROM projects WHERE user_id = ? AND (name LIKE ? OR description LIKE ?) LIMIT 5', [user.id, term, term]),
        query('SELECT id, title, status, deadline FROM goals WHERE user_id = ? AND (title LIKE ? OR description LIKE ?) LIMIT 5', [user.id, term, term]),
        query('SELECT id, title, category FROM notes WHERE user_id = ? AND archived = 0 AND (title LIKE ? OR content LIKE ?) LIMIT 5', [user.id, term, term]),
        query('SELECT id, name AS title, archived FROM habits WHERE user_id = ? AND name LIKE ? LIMIT 5', [user.id, term]),
        query('SELECT id, title, starts_at FROM events WHERE user_id = ? AND (title LIKE ? OR location LIKE ?) LIMIT 5', [user.id, term, term]),
        query('SELECT id, title, exam_date FROM exams WHERE user_id = ? AND title LIKE ? LIMIT 5', [user.id, term]),
        query('SELECT id, name AS title FROM study_subjects WHERE user_id = ? AND archived = 0 AND name LIKE ? LIMIT 5', [user.id, term]),
      ]);
      return {
        data: {
          tasks: tasks.map((r) => ({ id: String(r.id), title: r.title, status: toPublicTaskStatus(r.status), due_date: cleanDate(r.due_date) })),
          projects: projects.map((r) => ({ id: String(r.id), title: r.title, status: r.status })),
          goals: goals.map((r) => ({ id: String(r.id), title: r.title, status: r.status })),
          notes: notes.map((r) => ({ id: String(r.id), title: r.title, category: r.category })),
          habits: habits.map((r) => ({ id: String(r.id), title: r.title, archived: Boolean(r.archived) })),
          events: events.map((r) => ({ id: String(r.id), title: r.title, starts_at: r.starts_at })),
          exams: exams.map((r) => ({ id: String(r.id), title: r.title, exam_date: cleanDate(r.exam_date) })),
          study_subjects: subjects.map((r) => ({ id: String(r.id), title: r.title })),
        },
        links: [{ label: 'Open Dashboard', to: '/dashboard' }],
      };
    },
  },

  // ===================== TASKS & SUBTASKS =====================
  {
    name: 'list_tasks',
    description: 'List or filter tasks (supports overdue, due_today, due_tomorrow, incomplete, status, priority, search text, project_id).',
    parameters: {
      type: 'object',
      properties: {
        filter: { type: 'string', enum: ['all', 'incomplete', 'overdue', 'due_today', 'due_tomorrow', 'completed'] },
        priority: { type: 'string', enum: PRIORITIES },
        project_id: { type: 'string' },
        q: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
    schema: z.object({
      filter: z.enum(['all', 'incomplete', 'overdue', 'due_today', 'due_tomorrow', 'completed']).default('incomplete'),
      priority: z.enum(PRIORITIES).optional(),
      project_id: idSchema.optional(),
      q: z.string().trim().max(100).optional(),
      limit: z.number().int().min(1).max(50).default(25),
    }).strict(),
    async run(args, user) {
      const today = localDateInZone(new Date(), user.timezone || 'UTC');
      const tomorrow = addDays(today, 1);
      const where = ['t.user_id = ?'];
      const params = [user.id];
      if (args.filter === 'incomplete') where.push("t.status <> 'completed'");
      if (args.filter === 'overdue') {
        where.push("t.status <> 'completed' AND t.due_date < ?");
        params.push(today);
      }
      if (args.filter === 'due_today') {
        where.push("t.status <> 'completed' AND t.due_date = ?");
        params.push(today);
      }
      if (args.filter === 'due_tomorrow') {
        where.push("t.status <> 'completed' AND t.due_date = ?");
        params.push(tomorrow);
      }
      if (args.filter === 'completed') where.push("t.status = 'completed'");
      if (args.priority) {
        where.push('t.priority = ?');
        params.push(args.priority);
      }
      if (args.project_id) {
        where.push('t.project_id = ?');
        params.push(args.project_id);
      }
      if (args.q) {
        const escaped = args.q.replace(/[\\%_]/g, '\\$&');
        where.push('(t.title LIKE ? OR t.description LIKE ?)');
        params.push(`%${escaped}%`, `%${escaped}%`);
      }
      const rows = await query(
        `SELECT t.id, t.title, t.description, t.status, t.priority, t.category, t.due_date, t.estimated_min,
                t.project_id, p.name AS project_name,
                (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.user_id = t.user_id) AS subtask_total,
                (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.user_id = t.user_id AND s.done = 1) AS subtask_done
         FROM tasks t
         LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
         WHERE ${where.join(' AND ')}
         ORDER BY t.due_date IS NULL, t.due_date ASC, FIELD(t.priority, 'urgent','high','medium','low'), t.id ASC
         LIMIT ${toSqlLimit(args.limit, 25)}`,
        params
      );
      const formatted = rows.map((r) => ({
        id: String(r.id),
        title: r.title,
        status: toPublicTaskStatus(r.status),
        priority: r.priority,
        due_date: cleanDate(r.due_date),
        category: r.category || null,
        estimated_min: r.estimated_min ? Number(r.estimated_min) : null,
        project_id: r.project_id ? String(r.project_id) : null,
        project_name: r.project_name || null,
        overdue: Boolean(r.due_date && cleanDate(r.due_date) < today && r.status !== 'completed'),
        subtasks: { total: Number(r.subtask_total || 0), completed: Number(r.subtask_done || 0) },
      }));
      const ordered = args.filter === 'overdue' || args.filter === 'due_today'
        ? rankTasks(formatted, today)
        : formatted;
      return {
        data: { filter: args.filter, count: ordered.length, today, tasks: ordered },
        links: [{ label: 'Open Tasks', to: '/tasks' }],
      };
    },
  },
  {
    name: 'create_task',
    description: 'Create a new task with optional due date, time, priority, category, estimate, or project link.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        priority: { type: 'string', enum: PRIORITIES },
        due_date: { type: 'string', description: 'YYYY-MM-DD' },
        category: { type: 'string' },
        estimated_min: { type: 'integer' },
        project_id: { type: 'string' },
      },
      required: ['title'],
    },
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().max(4000).nullable().optional(),
      priority: z.enum(PRIORITIES).default('medium'),
      due_date: dateSchema.nullable().optional(),
      category: z.string().trim().max(60).nullable().optional(),
      estimated_min: z.number().int().min(1).max(1440).nullable().optional(),
      project_id: idSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      if (args.project_id) await assertOwnedProject(pool, user.id, args.project_id, { allowArchived: false });
      const [result] = await pool.execute(
        `INSERT INTO tasks
           (user_id, project_id, title, description, category, status, priority, due_date, estimated_min)
         VALUES (?, ?, ?, ?, ?, 'todo', ?, ?, ?)`,
        [
          user.id, args.project_id ?? null, args.title, args.description ?? null,
          args.category ?? null, args.priority, args.due_date ?? null,
          args.estimated_min ?? null,
        ]
      );
      if (args.project_id) {
        await recordProjectActivity(pool, user.id, args.project_id, 'task_created', `Added task "${args.title}"`).catch(() => {});
      }
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return {
        data: {
          created: true,
          task: {
            id: String(result.insertId),
            title: args.title,
            status: 'pending',
            priority: args.priority,
            due_date: args.due_date ?? null,
            project_id: args.project_id ?? null,
          },
        },
        mutatedPaths: ['/tasks', '/dashboard', '/planner', '/calendar'],
        links: [{ label: 'Open Tasks', to: `/tasks?task=${result.insertId}` }],
      };
    },
  },
  {
    name: 'update_task',
    description: 'Update an existing task\'s title, description, priority, status, due date/time, category, or estimate.',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string' },
        title_query: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        priority: { type: 'string', enum: PRIORITIES },
        status: { type: 'string', enum: TASK_STATUSES },
        due_date: { type: 'string' },
        category: { type: 'string' },
        estimated_min: { type: 'integer' },
      },
    },
    schema: z.object({
      task_id: idSchema.optional(),
      title_query: z.string().trim().min(1).max(160).optional(),
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().max(4000).nullable().optional(),
      priority: z.enum(PRIORITIES).optional(),
      status: z.enum(TASK_STATUSES).optional(),
      due_date: dateSchema.nullable().optional(),
      category: z.string().trim().max(60).nullable().optional(),
      estimated_min: z.number().int().min(1).max(1440).nullable().optional(),
    }).strict(),
    async run(args, user) {
      const current = await resolveTaskByIdOrTitle(user.id, args);
      const nextStatusDb = args.status ? toDbTaskStatus(args.status) : toDbTaskStatus(current.status);
      const completingNow = nextStatusDb === 'completed' && current.status !== 'completed';
      const reopening = nextStatusDb !== 'completed' && current.status === 'completed';
      const completedAt = completingNow ? sqlNowUtc() : reopening ? null : current.completed_at;
      await pool.execute(
        `UPDATE tasks
         SET title = ?, description = ?, priority = ?, status = ?, due_date = ?,
             category = ?, estimated_min = ?, completed_at = ?
         WHERE id = ? AND user_id = ?`,
        [
          args.title ?? current.title,
          args.description !== undefined ? args.description : current.description,
          args.priority ?? current.priority,
          nextStatusDb,
          args.due_date !== undefined ? args.due_date : cleanDate(current.due_date),
          args.category !== undefined ? args.category : current.category,
          args.estimated_min !== undefined ? args.estimated_min : current.estimated_min,
          completedAt,
          current.id,
          user.id,
        ]
      );
      if (completingNow) {
        await processTaskCompletionReward(user.id, user.timezone, { ...current, status: 'completed' }).catch(() => {});
      }
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return {
        data: {
          updated: true,
          task: {
            id: String(current.id),
            title: args.title ?? current.title,
            status: toPublicTaskStatus(nextStatusDb),
            priority: args.priority ?? current.priority,
            due_date: args.due_date !== undefined ? args.due_date : cleanDate(current.due_date),
          },
        },
        mutatedPaths: ['/tasks', '/dashboard', '/planner', '/calendar'],
        links: [{ label: 'Open Tasks', to: `/tasks?task=${current.id}` }],
      };
    },
  },
  {
    name: 'complete_task',
    description: 'Mark a task as completed by task_id or unambiguous title.',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string' },
        title_query: { type: 'string' },
      },
    },
    schema: z.object({
      task_id: idSchema.optional(),
      title_query: z.string().trim().min(1).max(160).optional(),
    }).strict(),
    async run(args, user) {
      const current = await resolveTaskByIdOrTitle(user.id, args);
      if (current.status === 'completed') {
        return { data: { already_completed: true, task_id: String(current.id), title: current.title }, links: [{ label: 'Open Tasks', to: '/tasks' }] };
      }
      await pool.execute("UPDATE tasks SET status = 'completed', completed_at = ? WHERE id = ? AND user_id = ?", [sqlNowUtc(), current.id, user.id]);
      if (current.project_id) {
        await recordProjectActivity(pool, user.id, current.project_id, 'task_completed', `Completed task "${current.title}"`).catch(() => {});
      }
      await processTaskCompletionReward(user.id, user.timezone, { ...current, status: 'completed' }).catch(() => {});
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return {
        data: { completed: true, task_id: String(current.id), title: current.title },
        mutatedPaths: ['/tasks', '/dashboard', '/planner', '/productivity'],
        links: [{ label: 'Open Tasks', to: '/tasks' }],
      };
    },
  },
  {
    name: 'delete_task',
    riskLevel: 'delete',
    description: 'Permanently delete a task and its subtasks. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { task_id: { type: 'string' } },
      required: ['task_id'],
    },
    schema: z.object({ task_id: idSchema }).strict(),
    async preview(args, user) {
      const current = await loadOwnedTask(user.id, args.task_id);
      return {
        summary: `Delete task "${current.title}"${current.due_date ? ` (due ${cleanDate(current.due_date)})` : ''}`,
        impact: { type: 'task', id: String(current.id), title: current.title, permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM tasks WHERE id = ? AND user_id = ?', [args.task_id, user.id]);
      if (!result.affectedRows) throw notFound('Task not found');
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return {
        data: { deleted: true, task_id: args.task_id },
        mutatedPaths: ['/tasks', '/dashboard', '/planner', '/calendar'],
        links: [{ label: 'Open Tasks', to: '/tasks' }],
      };
    },
  },
  {
    name: 'bulk_reschedule_tasks',
    riskLevel: 'bulk',
    description: 'Move multiple unfinished tasks (overdue, due_today, or specific task_ids) to a new target date (e.g., tomorrow). Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        target_date: { type: 'string', description: 'Target due date YYYY-MM-DD.' },
        scope: { type: 'string', enum: ['overdue', 'due_today', 'overdue_and_today', 'task_ids'] },
        task_ids: { type: 'array', items: { type: 'string' }, description: 'Required when scope="task_ids".' },
      },
      required: ['target_date', 'scope'],
    },
    schema: z.object({
      target_date: dateSchema,
      scope: z.enum(['overdue', 'due_today', 'overdue_and_today', 'task_ids']),
      task_ids: z.array(idSchema).min(1).max(100).optional(),
    }).strict(),
    async preview(args, user) {
      const today = localDateInZone(new Date(), user.timezone || 'UTC');
      let tasks = [];
      if (args.scope === 'overdue') {
        tasks = await query("SELECT id, title, due_date FROM tasks WHERE user_id = ? AND status <> 'completed' AND due_date < ? ORDER BY due_date ASC", [user.id, today]);
      } else if (args.scope === 'due_today') {
        tasks = await query("SELECT id, title, due_date FROM tasks WHERE user_id = ? AND status <> 'completed' AND due_date = ? ORDER BY id ASC", [user.id, today]);
      } else if (args.scope === 'overdue_and_today') {
        tasks = await query("SELECT id, title, due_date FROM tasks WHERE user_id = ? AND status <> 'completed' AND due_date <= ? ORDER BY due_date ASC", [user.id, today]);
      } else {
        if (!args.task_ids?.length) throw badRequest('Provide task_ids when scope is task_ids');
        const placeholders = args.task_ids.map(() => '?').join(',');
        tasks = await query(`SELECT id, title, due_date FROM tasks WHERE user_id = ? AND status <> 'completed' AND id IN (${placeholders})`, [user.id, ...args.task_ids]);
      }
      if (tasks.length === 0) throw notFound('No matching unfinished tasks were found to reschedule.');
      return {
        summary: `Move ${tasks.length} unfinished task${tasks.length === 1 ? '' : 's'} to ${args.target_date}`,
        impact: {
          type: 'bulk_reschedule_tasks',
          target_date: args.target_date,
          count: tasks.length,
          tasks: tasks.slice(0, 15).map((t) => ({ id: String(t.id), title: t.title, from: cleanDate(t.due_date) })),
        },
        resolvedArgs: { target_date: args.target_date, scope: 'task_ids', task_ids: tasks.map((t) => String(t.id)) },
      };
    },
    async run(args, user) {
      const ids = args.task_ids || [];
      if (!ids.length) throw badRequest('No task IDs to reschedule');
      const placeholders = ids.map(() => '?').join(',');
      const [result] = await pool.execute(
        `UPDATE tasks SET due_date = ? WHERE user_id = ? AND status <> 'completed' AND id IN (${placeholders})`,
        [args.target_date, user.id, ...ids]
      );
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return {
        data: { rescheduled: true, count: Number(result.affectedRows || 0), target_date: args.target_date, task_ids: ids },
        mutatedPaths: ['/tasks', '/dashboard', '/planner', '/calendar'],
        links: [{ label: 'Open Tasks', to: '/tasks' }],
      };
    },
  },
  {
    name: 'list_subtasks',
    description: 'List subtasks for a task.',
    parameters: {
      type: 'object',
      properties: { task_id: { type: 'string' } },
      required: ['task_id'],
    },
    schema: z.object({ task_id: idSchema }).strict(),
    async run(args, user) {
      const task = await loadOwnedTask(user.id, args.task_id);
      const rows = await query('SELECT id, title, done, sort_order FROM subtasks WHERE user_id = ? AND task_id = ? ORDER BY sort_order ASC, id ASC', [user.id, task.id]);
      return {
        data: {
          task_id: String(task.id),
          task_title: task.title,
          subtasks: rows.map((r) => ({ id: String(r.id), title: r.title, completed: Boolean(r.done) })),
        },
        links: [{ label: 'Open Task', to: `/tasks?task=${task.id}` }],
      };
    },
  },
  {
    name: 'create_subtask',
    description: 'Add a subtask to an existing task.',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string' },
        title: { type: 'string' },
      },
      required: ['task_id', 'title'],
    },
    schema: z.object({
      task_id: idSchema,
      title: z.string().trim().min(1).max(200),
    }).strict(),
    async run(args, user) {
      const task = await loadOwnedTask(user.id, args.task_id);
      const [maxRows] = await query('SELECT COALESCE(MAX(sort_order), -1) AS pos FROM subtasks WHERE user_id = ? AND task_id = ?', [user.id, task.id]);
      const [result] = await pool.execute(
        'INSERT INTO subtasks (user_id, task_id, title, done, sort_order) VALUES (?, ?, ?, 0, ?)',
        [user.id, task.id, args.title, Number(maxRows?.pos ?? -1) + 1]
      );
      return {
        data: { created: true, subtask: { id: String(result.insertId), task_id: String(task.id), title: args.title, completed: false } },
        mutatedPaths: ['/tasks'],
        links: [{ label: 'Open Task', to: `/tasks?task=${task.id}` }],
      };
    },
  },
  {
    name: 'update_subtask',
    description: 'Toggle completion or rename a subtask.',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string' },
        subtask_id: { type: 'string' },
        title: { type: 'string' },
        completed: { type: 'boolean' },
      },
      required: ['task_id', 'subtask_id'],
    },
    schema: z.object({
      task_id: idSchema,
      subtask_id: idSchema,
      title: z.string().trim().min(1).max(200).optional(),
      completed: z.boolean().optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT * FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ? LIMIT 1', [args.subtask_id, args.task_id, user.id]);
      if (!current) throw notFound('Subtask not found');
      await pool.execute(
        'UPDATE subtasks SET title = ?, done = ? WHERE id = ? AND task_id = ? AND user_id = ?',
        [args.title ?? current.title, args.completed !== undefined ? (args.completed ? 1 : 0) : current.done, args.subtask_id, args.task_id, user.id]
      );
      return {
        data: { updated: true, subtask_id: args.subtask_id, completed: args.completed !== undefined ? args.completed : Boolean(current.done) },
        mutatedPaths: ['/tasks'],
        links: [{ label: 'Open Task', to: `/tasks?task=${args.task_id}` }],
      };
    },
  },
  {
    name: 'delete_subtask',
    riskLevel: 'delete',
    description: 'Delete a subtask permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string' },
        subtask_id: { type: 'string' },
      },
      required: ['task_id', 'subtask_id'],
    },
    schema: z.object({ task_id: idSchema, subtask_id: idSchema }).strict(),
    async preview(args, user) {
      const [row] = await query('SELECT id, title FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ? LIMIT 1', [args.subtask_id, args.task_id, user.id]);
      if (!row) throw notFound('Subtask not found');
      return {
        summary: `Delete subtask "${row.title}"`,
        impact: { type: 'subtask', id: String(row.id), task_id: args.task_id, title: row.title, permanent: true },
      };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ?', [args.subtask_id, args.task_id, user.id]);
      if (!result.affectedRows) throw notFound('Subtask not found');
      return { data: { deleted: true, subtask_id: args.subtask_id }, mutatedPaths: ['/tasks'], links: [{ label: 'Open Task', to: `/tasks?task=${args.task_id}` }] };
    },
  },

  // ===================== HABITS =====================
  {
    name: 'list_habits',
    description: 'List active habits with today\'s completion status, streaks, and consistency rates.',
    parameters: {
      type: 'object',
      properties: { include_archived: { type: 'boolean' } },
    },
    schema: z.object({ include_archived: z.boolean().default(false) }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const [pref] = await query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]);
      const weekStartsOn = Number(pref?.week_starts_on ?? 6);
      const [habits, logs] = await Promise.all([
        query(`SELECT * FROM habits WHERE user_id = ? ${args.include_archived ? '' : 'AND archived = 0'} ORDER BY archived ASC, created_at DESC`, [user.id]),
        query('SELECT habit_id, log_date FROM habit_logs WHERE user_id = ? AND log_date >= ? AND log_date <= ?', [user.id, addDays(today, -90), today]),
      ]);
      const byHabit = new Map();
      for (const l of logs) {
        const k = String(l.habit_id);
        if (!byHabit.has(k)) byHabit.set(k, []);
        byHabit.get(k).push(cleanDate(l.log_date));
      }
      return {
        data: {
          today,
          habits: habits.map((h) => {
            const pub = {
              id: String(h.id), name: h.name, category: h.category || null,
              frequency: h.frequency, days_of_week: Number(h.days_of_week || 0),
              weekly_target: h.weekly_target == null ? null : Number(h.weekly_target),
              archived: Boolean(h.archived),
              created_local_date: createdLocalDate(h.created_at, tz),
            };
            const dates = byHabit.get(pub.id) || [];
            const stats = calculateHabitStats(pub, dates, today, weekStartsOn);
            return {
              ...pub,
              scheduled_today: h.frequency === 'weekly' || isHabitScheduled(pub, today),
              completed_today: dates.includes(today),
              stats,
            };
          }),
        },
        links: [{ label: 'Open Habits', to: '/habits' }],
      };
    },
  },
  {
    name: 'create_habit',
    description: 'Create a new daily, weekly, or specific-days habit.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        category: { type: 'string' },
        frequency: { type: 'string', enum: ['daily', 'weekly', 'days'] },
        weekly_target: { type: 'integer', description: 'Times per week (1–7) when frequency="weekly".' },
        days_of_week: { type: 'array', items: { type: 'integer' }, description: 'Weekday numbers 0=Sun..6=Sat when frequency="days".' },
        target_notes: { type: 'string' },
      },
      required: ['name'],
    },
    schema: z.object({
      name: z.string().trim().min(1).max(160),
      category: z.string().trim().max(60).nullable().optional(),
      frequency: z.enum(['daily', 'weekly', 'days']).default('daily'),
      weekly_target: z.number().int().min(1).max(7).nullable().optional(),
      days_of_week: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    }).strict(),
    async run(args, user) {
      let mask = 0;
      let weeklyTarget = null;
      if (args.frequency === 'days') {
        if (!args.days_of_week?.length) throw badRequest('Provide days_of_week (0=Sun..6=Sat) when frequency is "days"');
        mask = args.days_of_week.reduce((bits, d) => bits | (1 << d), 0);
      } else if (args.frequency === 'weekly') {
        weeklyTarget = args.weekly_target || 3;
      }
      const [result] = await pool.execute(
        `INSERT INTO habits (user_id, name, category, color, icon, frequency, days_of_week, weekly_target, archived)
         VALUES (?, ?, ?, ?, 'flame', ?, ?, ?, 0)`,
        [user.id, args.name, args.category ?? null, args.color ?? '#155e63', args.frequency, mask, weeklyTarget]
      );
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return {
        data: { created: true, habit: { id: String(result.insertId), name: args.name, frequency: args.frequency, weekly_target: weeklyTarget, days_of_week: mask } },
        mutatedPaths: ['/habits', '/dashboard'],
        links: [{ label: 'Open Habits', to: `/habits?habit=${result.insertId}` }],
      };
    },
  },
  {
    name: 'update_habit',
    description: 'Update an existing habit\'s name, category, or schedule.',
    parameters: {
      type: 'object',
      properties: {
        habit_id: { type: 'string' },
        name: { type: 'string' },
        category: { type: 'string' },
        frequency: { type: 'string', enum: ['daily', 'weekly', 'days'] },
        weekly_target: { type: 'integer' },
      },
      required: ['habit_id'],
    },
    schema: z.object({
      habit_id: idSchema,
      name: z.string().trim().min(1).max(160).optional(),
      category: z.string().trim().max(60).nullable().optional(),
      frequency: z.enum(['daily', 'weekly', 'days']).optional(),
      weekly_target: z.number().int().min(1).max(7).nullable().optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT * FROM habits WHERE id = ? AND user_id = ? LIMIT 1', [args.habit_id, user.id]);
      if (!current) throw notFound('Habit not found');
      await pool.execute(
        'UPDATE habits SET name = ?, category = ?, frequency = ?, weekly_target = ? WHERE id = ? AND user_id = ?',
        [
          args.name ?? current.name,
          args.category !== undefined ? args.category : current.category,
          args.frequency ?? current.frequency,
          args.weekly_target !== undefined ? args.weekly_target : current.weekly_target,
          args.habit_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, habit_id: args.habit_id, name: args.name ?? current.name },
        mutatedPaths: ['/habits', '/dashboard'],
        links: [{ label: 'Open Habits', to: `/habits?habit=${args.habit_id}` }],
      };
    },
  },
  {
    name: 'complete_habit',
    description: 'Log a habit check-in for today (or a specified past date). Matches by habit_id or unambiguous habit_name.',
    parameters: {
      type: 'object',
      properties: {
        habit_id: { type: 'string' },
        habit_name: { type: 'string' },
        log_date: { type: 'string', description: 'YYYY-MM-DD (defaults to today; cannot be future).' },
      },
    },
    schema: z.object({
      habit_id: idSchema.optional(),
      habit_name: z.string().trim().min(1).max(160).optional(),
      log_date: dateSchema.optional(),
    }).strict(),
    async run(args, user) {
      const tz = user.timezone || 'UTC';
      const today = localDateInZone(new Date(), tz);
      const logDate = args.log_date || today;
      if (logDate > today) throw badRequest('Cannot log a habit for a future date');
      const habit = await resolveHabitByIdOrName(user.id, args);
      if (habit.archived) throw conflict('Restore this archived habit before checking it in');
      const created = createdLocalDate(habit.created_at, tz);
      if (created && logDate < created) throw badRequest(`This habit was created on ${created}, so it cannot be logged before then`);
      if (!isHabitScheduled(habit, logDate)) throw conflict(`"${habit.name}" is not scheduled on ${logDate}`);

      const [existing] = await query('SELECT id FROM habit_logs WHERE user_id = ? AND habit_id = ? AND log_date = ? LIMIT 1', [user.id, habit.id, logDate]);
      if (existing) {
        return { data: { already_completed: true, habit_id: String(habit.id), name: habit.name, log_date: logDate }, links: [{ label: 'Open Habits', to: '/habits' }] };
      }
      await pool.execute('INSERT INTO habit_logs (user_id, habit_id, log_date) VALUES (?, ?, ?)', [user.id, habit.id, logDate]);
      await processHabitCheckInReward(user.id, tz, habit, logDate).catch(() => {});
      await recordUserActivitySnapshot(user.id, tz).catch(() => {});
      const logs = await query('SELECT log_date FROM habit_logs WHERE user_id = ? AND habit_id = ?', [user.id, habit.id]);
      const [pref] = await query('SELECT week_starts_on FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]);
      const stats = calculateHabitStats({ ...habit, created_local_date: created }, logs.map((l) => cleanDate(l.log_date)), today, Number(pref?.week_starts_on ?? 6));
      return {
        data: { completed: true, habit_id: String(habit.id), name: habit.name, log_date: logDate, stats },
        mutatedPaths: ['/habits', '/dashboard', '/productivity'],
        links: [{ label: 'Open Habits', to: `/habits?habit=${habit.id}` }],
      };
    },
  },
  {
    name: 'unlog_habit_checkin',
    riskLevel: 'delete',
    description: 'Remove a logged habit check-in for a date. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: {
        habit_id: { type: 'string' },
        log_date: { type: 'string' },
      },
      required: ['habit_id', 'log_date'],
    },
    schema: z.object({ habit_id: idSchema, log_date: dateSchema }).strict(),
    async preview(args, user) {
      const [habit] = await query('SELECT id, name FROM habits WHERE id = ? AND user_id = ? LIMIT 1', [args.habit_id, user.id]);
      if (!habit) throw notFound('Habit not found');
      return {
        summary: `Undo check-in for habit "${habit.name}" on ${args.log_date}`,
        impact: { type: 'habit_log', habit_id: args.habit_id, name: habit.name, log_date: args.log_date },
      };
    },
    async run(args, user) {
      await pool.execute('DELETE FROM habit_logs WHERE user_id = ? AND habit_id = ? AND log_date = ?', [user.id, args.habit_id, args.log_date]);
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return { data: { removed: true, habit_id: args.habit_id, log_date: args.log_date }, mutatedPaths: ['/habits', '/dashboard'], links: [{ label: 'Open Habits', to: '/habits' }] };
    },
  },
  {
    name: 'archive_habit',
    riskLevel: 'delete',
    description: 'Archive a habit so it no longer appears in today\'s checklist. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: { habit_id: { type: 'string' } },
      required: ['habit_id'],
    },
    schema: z.object({ habit_id: idSchema }).strict(),
    async preview(args, user) {
      const [habit] = await query('SELECT id, name FROM habits WHERE id = ? AND user_id = ? LIMIT 1', [args.habit_id, user.id]);
      if (!habit) throw notFound('Habit not found');
      return { summary: `Archive habit "${habit.name}"`, impact: { type: 'habit', id: String(habit.id), name: habit.name, action: 'archive' } };
    },
    async run(args, user) {
      const [result] = await pool.execute('UPDATE habits SET archived = 1 WHERE id = ? AND user_id = ?', [args.habit_id, user.id]);
      if (!result.affectedRows) throw notFound('Habit not found');
      return { data: { archived: true, habit_id: args.habit_id }, mutatedPaths: ['/habits', '/dashboard'], links: [{ label: 'Open Habits', to: '/habits' }] };
    },
  },
  {
    name: 'delete_habit',
    riskLevel: 'delete',
    description: 'Permanently delete a habit and all of its logs. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { habit_id: { type: 'string' } },
      required: ['habit_id'],
    },
    schema: z.object({ habit_id: idSchema }).strict(),
    async preview(args, user) {
      const [habit] = await query('SELECT id, name FROM habits WHERE id = ? AND user_id = ? LIMIT 1', [args.habit_id, user.id]);
      if (!habit) throw notFound('Habit not found');
      return { summary: `Delete habit "${habit.name}" and its check-in history permanently`, impact: { type: 'habit', id: String(habit.id), name: habit.name, permanent: true } };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM habits WHERE id = ? AND user_id = ?', [args.habit_id, user.id]);
      if (!result.affectedRows) throw notFound('Habit not found');
      await recordUserActivitySnapshot(user.id, user.timezone).catch(() => {});
      return { data: { deleted: true, habit_id: args.habit_id }, mutatedPaths: ['/habits', '/dashboard'], links: [{ label: 'Open Habits', to: '/habits' }] };
    },
  },

  // ===================== GOALS & MILESTONES =====================
  {
    name: 'list_goals',
    description: 'List the user\'s goals with real progress percentages and deadlines.',
    parameters: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['all', 'active', 'paused', 'completed'] } },
    },
    schema: z.object({ status: z.enum(['all', 'active', 'paused', 'completed']).default('active') }).strict(),
    async run(args, user) {
      const statusClause = args.status === 'all' ? '' : 'AND g.status = ?';
      const params = args.status === 'all' ? [user.id] : [user.id, args.status];
      const rows = await query(
        `${goalSelect} WHERE g.user_id = ? AND g.archived_at IS NULL ${statusClause}
         ORDER BY g.status = 'active' DESC, g.deadline IS NULL, g.deadline ASC`,
        params
      );
      return {
        data: {
          goals: rows.map((g) => ({
            id: String(g.id),
            title: g.title,
            status: g.status,
            priority: g.priority,
            category: g.category || null,
            deadline: cleanDate(g.deadline),
            progress_method: g.progress_method,
            current_value: g.current_value,
            target_value: g.target_value,
            unit: g.unit || null,
            progress_percent: calculateGoalProgress(g).progress_percent,
            link: `/goals/${g.id}`,
          })),
        },
        links: [{ label: 'Open Goals', to: '/goals' }],
      };
    },
  },
  {
    name: 'get_goal_detail',
    description: 'Get full details and milestones for a specific goal.',
    parameters: {
      type: 'object',
      properties: { goal_id: { type: 'string' } },
      required: ['goal_id'],
    },
    schema: z.object({ goal_id: idSchema }).strict(),
    async run(args, user) {
      const goal = await loadOwnedGoal(user.id, args.goal_id);
      const milestones = await query(
        'SELECT id, title, due_date, completed_at, sort_order FROM goal_milestones WHERE user_id = ? AND goal_id = ? ORDER BY sort_order ASC, id ASC',
        [user.id, goal.id]
      );
      return {
        data: {
          goal: {
            id: String(goal.id),
            title: goal.title,
            description: goal.description || null,
            status: goal.status,
            priority: goal.priority,
            deadline: cleanDate(goal.deadline),
            progress_percent: calculateGoalProgress(goal).progress_percent,
            milestones: milestones.map((m) => ({
              id: String(m.id),
              title: m.title,
              due_date: cleanDate(m.due_date),
              completed: Boolean(m.completed_at),
            })),
          },
        },
        links: [{ label: `Open "${goal.title}"`, to: `/goals/${goal.id}` }],
      };
    },
  },
  {
    name: 'create_goal',
    description: 'Create a new personal goal (tracked by milestones or numeric target).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string' },
        priority: { type: 'string', enum: PRIORITIES },
        deadline: { type: 'string', description: 'YYYY-MM-DD' },
        progress_method: { type: 'string', enum: ['milestones', 'numeric'] },
        target_value: { type: 'number' },
        unit: { type: 'string' },
      },
      required: ['title'],
    },
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().max(4000).nullable().optional(),
      category: z.string().trim().max(60).nullable().optional(),
      priority: z.enum(PRIORITIES).default('medium'),
      deadline: dateSchema.nullable().optional(),
      progress_method: z.enum(['milestones', 'numeric']).default('milestones'),
      target_value: z.number().positive().nullable().optional(),
      unit: z.string().trim().max(40).nullable().optional(),
    }).strict(),
    async run(args, user) {
      if (args.progress_method === 'numeric' && !args.target_value) {
        throw badRequest('Provide target_value when progress_method is "numeric"');
      }
      const [result] = await pool.execute(
        `INSERT INTO goals (user_id, title, description, category, priority, status, deadline, progress_method, current_value, target_value, unit)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, 0, ?, ?)`,
        [
          user.id, args.title, args.description ?? null, args.category ?? null,
          args.priority, args.deadline ?? null, args.progress_method,
          args.progress_method === 'numeric' ? args.target_value : null,
          args.progress_method === 'numeric' ? (args.unit ?? null) : null,
        ]
      );
      return {
        data: { created: true, goal: { id: String(result.insertId), title: args.title, status: 'active', priority: args.priority } },
        mutatedPaths: ['/goals', '/dashboard'],
        links: [{ label: `Open "${args.title}"`, to: `/goals/${result.insertId}` }],
      };
    },
  },
  {
    name: 'update_goal_progress',
    description: 'Update the numeric current_value of a numeric goal.',
    parameters: {
      type: 'object',
      properties: {
        goal_id: { type: 'string' },
        current_value: { type: 'number' },
      },
      required: ['goal_id', 'current_value'],
    },
    schema: z.object({ goal_id: idSchema, current_value: z.number().min(0) }).strict(),
    async run(args, user) {
      const goal = await loadOwnedGoal(user.id, args.goal_id);
      if (goal.status === 'completed') throw conflict('Completed goals are read-only');
      if (goal.progress_method !== 'numeric') throw badRequest('This goal tracks progress via milestones');
      await pool.execute('UPDATE goals SET current_value = ? WHERE id = ? AND user_id = ?', [args.current_value, goal.id, user.id]);
      const updated = await loadOwnedGoal(user.id, args.goal_id);
      return {
        data: { updated: true, goal_id: String(goal.id), current_value: args.current_value, progress_percent: calculateGoalProgress(updated).progress_percent },
        mutatedPaths: ['/goals', '/dashboard'],
        links: [{ label: `Open "${goal.title}"`, to: `/goals/${goal.id}` }],
      };
    },
  },
  {
    name: 'update_goal_status',
    description: 'Change a goal status (active, paused, or completed).',
    parameters: {
      type: 'object',
      properties: {
        goal_id: { type: 'string' },
        status: { type: 'string', enum: GOAL_STATUSES },
      },
      required: ['goal_id', 'status'],
    },
    schema: z.object({ goal_id: idSchema, status: z.enum(GOAL_STATUSES) }).strict(),
    async run(args, user) {
      const goal = await loadOwnedGoal(user.id, args.goal_id);
      const completing = args.status === 'completed' && goal.status !== 'completed';
      await pool.execute(
        'UPDATE goals SET status = ?, completed_at = ? WHERE id = ? AND user_id = ?',
        [args.status, completing ? sqlNowUtc() : args.status === 'completed' ? goal.completed_at : null, goal.id, user.id]
      );
      if (completing) {
        await processGoalCompletionReward(user.id, user.timezone, { ...goal, status: 'completed' }).catch(() => {});
      }
      return {
        data: { updated: true, goal_id: String(goal.id), status: args.status },
        mutatedPaths: ['/goals', '/dashboard', '/productivity'],
        links: [{ label: `Open "${goal.title}"`, to: `/goals/${goal.id}` }],
      };
    },
  },
  {
    name: 'delete_goal',
    riskLevel: 'delete',
    description: 'Delete a goal and its milestones permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { goal_id: { type: 'string' } },
      required: ['goal_id'],
    },
    schema: z.object({ goal_id: idSchema }).strict(),
    async preview(args, user) {
      const goal = await loadOwnedGoal(user.id, args.goal_id);
      return { summary: `Delete goal "${goal.title}" and its milestones permanently`, impact: { type: 'goal', id: String(goal.id), title: goal.title, permanent: true } };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM goals WHERE id = ? AND user_id = ?', [args.goal_id, user.id]);
      if (!result.affectedRows) throw notFound('Goal not found');
      return { data: { deleted: true, goal_id: args.goal_id }, mutatedPaths: ['/goals', '/dashboard'], links: [{ label: 'Open Goals', to: '/goals' }] };
    },
  },
  {
    name: 'create_goal_milestone',
    description: 'Add a milestone to a goal.',
    parameters: {
      type: 'object',
      properties: {
        goal_id: { type: 'string' },
        title: { type: 'string' },
        due_date: { type: 'string' },
      },
      required: ['goal_id', 'title'],
    },
    schema: z.object({
      goal_id: idSchema,
      title: z.string().trim().min(1).max(200),
      due_date: dateSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      const goal = await loadOwnedGoal(user.id, args.goal_id);
      if (goal.status === 'completed') throw conflict('Completed goals are read-only');
      const [maxRows] = await query('SELECT COALESCE(MAX(sort_order), -1) AS pos FROM goal_milestones WHERE user_id = ? AND goal_id = ?', [user.id, goal.id]);
      const [result] = await pool.execute(
        'INSERT INTO goal_milestones (user_id, goal_id, title, due_date, sort_order) VALUES (?, ?, ?, ?, ?)',
        [user.id, goal.id, args.title, args.due_date ?? null, Number(maxRows?.pos ?? -1) + 1]
      );
      return {
        data: { created: true, milestone: { id: String(result.insertId), goal_id: String(goal.id), title: args.title } },
        mutatedPaths: ['/goals', '/dashboard'],
        links: [{ label: `Open "${goal.title}"`, to: `/goals/${goal.id}` }],
      };
    },
  },
  {
    name: 'complete_goal_milestone',
    description: 'Mark a goal milestone as completed.',
    parameters: {
      type: 'object',
      properties: {
        goal_id: { type: 'string' },
        milestone_id: { type: 'string' },
      },
      required: ['goal_id', 'milestone_id'],
    },
    schema: z.object({ goal_id: idSchema, milestone_id: idSchema }).strict(),
    async run(args, user) {
      const goal = await loadOwnedGoal(user.id, args.goal_id);
      const milestone = await loadOwnedGoalMilestone(user.id, args.goal_id, args.milestone_id);
      if (milestone.completed_at) {
        return { data: { already_completed: true, milestone_id: String(milestone.id), title: milestone.title } };
      }
      await pool.execute('UPDATE goal_milestones SET completed_at = ? WHERE id = ? AND goal_id = ? AND user_id = ?', [sqlNowUtc(), milestone.id, goal.id, user.id]);
      await processGoalMilestoneReward(user.id, user.timezone, goal, milestone).catch(() => {});
      const updated = await loadOwnedGoal(user.id, args.goal_id);
      return {
        data: { completed: true, milestone_id: String(milestone.id), title: milestone.title, goal_progress_percent: calculateGoalProgress(updated).progress_percent },
        mutatedPaths: ['/goals', '/dashboard', '/productivity'],
        links: [{ label: `Open "${goal.title}"`, to: `/goals/${goal.id}` }],
      };
    },
  },
  {
    name: 'delete_goal_milestone',
    riskLevel: 'delete',
    description: 'Delete a goal milestone permanently. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: { goal_id: { type: 'string' }, milestone_id: { type: 'string' } },
      required: ['goal_id', 'milestone_id'],
    },
    schema: z.object({ goal_id: idSchema, milestone_id: idSchema }).strict(),
    async preview(args, user) {
      const milestone = await loadOwnedGoalMilestone(user.id, args.goal_id, args.milestone_id);
      return { summary: `Delete goal milestone "${milestone.title}"`, impact: { type: 'goal_milestone', id: String(milestone.id), goal_id: args.goal_id, permanent: true } };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM goal_milestones WHERE id = ? AND goal_id = ? AND user_id = ?', [args.milestone_id, args.goal_id, user.id]);
      if (!result.affectedRows) throw notFound('Milestone not found');
      return { data: { deleted: true, milestone_id: args.milestone_id }, mutatedPaths: ['/goals', '/dashboard'], links: [{ label: 'Open Goal', to: `/goals/${args.goal_id}` }] };
    },
  },

  // ===================== PROJECTS & MILESTONES =====================
  {
    name: 'list_projects',
    description: 'List projects with task counts and completion progress.',
    parameters: {
      type: 'object',
      properties: { include_archived: { type: 'boolean' } },
    },
    schema: z.object({ include_archived: z.boolean().default(false) }).strict(),
    async run(args, user) {
      const rows = await query(
        `SELECT p.id, p.name, p.status, p.priority, p.category, p.deadline,
                (SELECT COUNT(*) FROM tasks t WHERE t.user_id = p.user_id AND t.project_id = p.id) AS total_tasks,
                (SELECT COUNT(*) FROM tasks t WHERE t.user_id = p.user_id AND t.project_id = p.id AND t.status = 'completed') AS completed_tasks
         FROM projects p
         WHERE p.user_id = ? ${args.include_archived ? '' : "AND p.status <> 'archived'"}
         ORDER BY p.status = 'active' DESC, p.deadline IS NULL, p.deadline ASC`,
        [user.id]
      );
      return {
        data: {
          projects: rows.map((p) => {
            const total = Number(p.total_tasks || 0);
            const done = Number(p.completed_tasks || 0);
            return {
              id: String(p.id),
              name: p.name,
              status: p.status,
              priority: p.priority,
              deadline: cleanDate(p.deadline),
              total_tasks: total,
              completed_tasks: done,
              progress_percent: total ? Math.round((done / total) * 100) : 0,
              link: `/projects/${p.id}`,
            };
          }),
        },
        links: [{ label: 'Open Projects', to: '/projects' }],
      };
    },
  },
  {
    name: 'get_project_detail',
    description: 'Get details, tasks, and milestones for a project.',
    parameters: {
      type: 'object',
      properties: { project_id: { type: 'string' } },
      required: ['project_id'],
    },
    schema: z.object({ project_id: idSchema }).strict(),
    async run(args, user) {
      const project = await loadOwnedProject(user.id, args.project_id);
      const [tasks, milestones] = await Promise.all([
        query('SELECT id, title, status, priority, due_date FROM tasks WHERE user_id = ? AND project_id = ? ORDER BY status = \'completed\', due_date IS NULL, due_date ASC LIMIT 30', [user.id, project.id]),
        query('SELECT id, title, completed_at, due_date FROM project_milestones WHERE user_id = ? AND project_id = ? ORDER BY due_date IS NULL, due_date ASC', [user.id, project.id]),
      ]);
      return {
        data: {
          project: {
            id: String(project.id),
            name: project.name,
            description: project.description || null,
            status: project.status,
            priority: project.priority,
            deadline: cleanDate(project.deadline),
            tasks: tasks.map((t) => ({ id: String(t.id), title: t.title, status: toPublicTaskStatus(t.status), priority: t.priority, due_date: cleanDate(t.due_date) })),
            milestones: milestones.map((m) => ({ id: String(m.id), title: m.title, completed: Boolean(m.completed_at), due_date: cleanDate(m.due_date) })),
          },
        },
        links: [{ label: `Open "${project.name}"`, to: `/projects/${project.id}` }],
      };
    },
  },
  {
    name: 'create_project',
    description: 'Create a new project.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string' },
        priority: { type: 'string', enum: PRIORITIES },
        status: { type: 'string', enum: ['planning', 'active', 'on_hold'] },
        deadline: { type: 'string' },
      },
      required: ['name'],
    },
    schema: z.object({
      name: z.string().trim().min(1).max(160),
      description: z.string().trim().max(4000).nullable().optional(),
      category: z.string().trim().max(60).nullable().optional(),
      priority: z.enum(PRIORITIES).default('medium'),
      status: z.enum(['planning', 'active', 'on_hold']).default('active'),
      deadline: dateSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      const [result] = await pool.execute(
        `INSERT INTO projects (user_id, name, description, category, status, priority, deadline, color)
         VALUES (?, ?, ?, ?, ?, ?, ?, '#155e63')`,
        [user.id, args.name, args.description ?? null, args.category ?? null, args.status, args.priority, args.deadline ?? null]
      );
      await recordProjectActivity(pool, user.id, result.insertId, 'created', `Created project "${args.name}"`).catch(() => {});
      return {
        data: { created: true, project: { id: String(result.insertId), name: args.name, status: args.status, priority: args.priority } },
        mutatedPaths: ['/projects', '/dashboard'],
        links: [{ label: `Open "${args.name}"`, to: `/projects/${result.insertId}` }],
      };
    },
  },
  {
    name: 'update_project',
    description: 'Update a project\'s name, status, priority, description, or deadline.',
    parameters: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string', enum: PROJECT_STATUSES },
        priority: { type: 'string', enum: PRIORITIES },
        deadline: { type: 'string' },
      },
      required: ['project_id'],
    },
    schema: z.object({
      project_id: idSchema,
      name: z.string().trim().min(1).max(160).optional(),
      description: z.string().trim().max(4000).nullable().optional(),
      status: z.enum(PROJECT_STATUSES).optional(),
      priority: z.enum(PRIORITIES).optional(),
      deadline: dateSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      const current = await loadOwnedProject(user.id, args.project_id);
      const nextStatus = args.status ?? current.status;
      await pool.execute(
        'UPDATE projects SET name = ?, description = ?, status = ?, priority = ?, deadline = ? WHERE id = ? AND user_id = ?',
        [
          args.name ?? current.name,
          args.description !== undefined ? args.description : current.description,
          nextStatus,
          args.priority ?? current.priority,
          args.deadline !== undefined ? args.deadline : cleanDate(current.deadline),
          args.project_id,
          user.id,
        ]
      );
      if (nextStatus === 'completed' && current.status !== 'completed') {
        await processProjectCompletionReward(user.id, user.timezone, { ...current, status: 'completed' }).catch(() => {});
      }
      await recordProjectActivity(pool, user.id, args.project_id, 'updated', `Updated project details`).catch(() => {});
      return {
        data: { updated: true, project_id: args.project_id, name: args.name ?? current.name, status: nextStatus },
        mutatedPaths: ['/projects', '/dashboard'],
        links: [{ label: 'Open Project', to: `/projects/${args.project_id}` }],
      };
    },
  },
  {
    name: 'delete_project',
    riskLevel: 'delete',
    description: 'Delete a project permanently. Always requires user confirmation.',
    parameters: {
      type: 'object',
      properties: { project_id: { type: 'string' } },
      required: ['project_id'],
    },
    schema: z.object({ project_id: idSchema }).strict(),
    async preview(args, user) {
      const project = await loadOwnedProject(user.id, args.project_id);
      return { summary: `Delete project "${project.name}" permanently`, impact: { type: 'project', id: String(project.id), name: project.name, permanent: true } };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM projects WHERE id = ? AND user_id = ?', [args.project_id, user.id]);
      if (!result.affectedRows) throw notFound('Project not found');
      return { data: { deleted: true, project_id: args.project_id }, mutatedPaths: ['/projects', '/dashboard'], links: [{ label: 'Open Projects', to: '/projects' }] };
    },
  },
  {
    name: 'create_project_milestone',
    description: 'Add a milestone to a project.',
    parameters: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        title: { type: 'string' },
        due_date: { type: 'string' },
      },
      required: ['project_id', 'title'],
    },
    schema: z.object({
      project_id: idSchema,
      title: z.string().trim().min(1).max(200),
      due_date: dateSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      const project = await loadOwnedProject(user.id, args.project_id);
      const [maxRows] = await query('SELECT COALESCE(MAX(sort_order), -1) AS pos FROM project_milestones WHERE user_id = ? AND project_id = ?', [user.id, project.id]);
      const [result] = await pool.execute(
        'INSERT INTO project_milestones (user_id, project_id, title, due_date, sort_order) VALUES (?, ?, ?, ?, ?)',
        [user.id, project.id, args.title, args.due_date ?? null, Number(maxRows?.pos ?? -1) + 1]
      );
      return {
        data: { created: true, milestone: { id: String(result.insertId), project_id: String(project.id), title: args.title } },
        mutatedPaths: ['/projects'],
        links: [{ label: `Open "${project.name}"`, to: `/projects/${project.id}` }],
      };
    },
  },
  {
    name: 'update_project_milestone',
    description: 'Update a project milestone\'s title, due date, or completion state.',
    parameters: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        milestone_id: { type: 'string' },
        title: { type: 'string' },
        completed: { type: 'boolean' },
        due_date: { type: 'string' },
      },
      required: ['project_id', 'milestone_id'],
    },
    schema: z.object({
      project_id: idSchema,
      milestone_id: idSchema,
      title: z.string().trim().min(1).max(200).optional(),
      completed: z.boolean().optional(),
      due_date: dateSchema.nullable().optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT * FROM project_milestones WHERE id = ? AND project_id = ? AND user_id = ? LIMIT 1', [args.milestone_id, args.project_id, user.id]);
      if (!current) throw notFound('Project milestone not found');
      const nextCompletedAt = args.completed !== undefined ? (args.completed ? (current.completed_at || sqlNowUtc()) : null) : current.completed_at;
      await pool.execute(
        'UPDATE project_milestones SET title = ?, completed_at = ?, due_date = ? WHERE id = ? AND project_id = ? AND user_id = ?',
        [
          args.title ?? current.title,
          nextCompletedAt,
          args.due_date !== undefined ? args.due_date : cleanDate(current.due_date),
          args.milestone_id,
          args.project_id,
          user.id,
        ]
      );
      return {
        data: { updated: true, milestone_id: args.milestone_id, completed: Boolean(nextCompletedAt) },
        mutatedPaths: ['/projects'],
        links: [{ label: 'Open Project', to: `/projects/${args.project_id}` }],
      };
    },
  },
  {
    name: 'delete_project_milestone',
    riskLevel: 'delete',
    description: 'Delete a project milestone permanently. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: { project_id: { type: 'string' }, milestone_id: { type: 'string' } },
      required: ['project_id', 'milestone_id'],
    },
    schema: z.object({ project_id: idSchema, milestone_id: idSchema }).strict(),
    async preview(args, user) {
      const [row] = await query('SELECT id, title FROM project_milestones WHERE id = ? AND project_id = ? AND user_id = ? LIMIT 1', [args.milestone_id, args.project_id, user.id]);
      if (!row) throw notFound('Project milestone not found');
      return { summary: `Delete project milestone "${row.title}"`, impact: { type: 'project_milestone', id: String(row.id), project_id: args.project_id, permanent: true } };
    },
    async run(args, user) {
      const [result] = await pool.execute('DELETE FROM project_milestones WHERE id = ? AND project_id = ? AND user_id = ?', [args.milestone_id, args.project_id, user.id]);
      if (!result.affectedRows) throw notFound('Project milestone not found');
      return { data: { deleted: true, milestone_id: args.milestone_id }, mutatedPaths: ['/projects'], links: [{ label: 'Open Project', to: `/projects/${args.project_id}` }] };
    },
  },

  // ===================== DASHBOARD & PREFERENCES =====================
  {
    name: 'get_preferences_and_widgets',
    description: 'Get the user\'s Havico preferences and current dashboard widget layout.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}).strict(),
    async run(_args, user) {
      const [prefs, widgets] = await Promise.all([
        query('SELECT currency, week_starts_on, pomodoro_focus_min, short_break_min, long_break_min, daily_focus_target_min, planner_start_time, planner_end_time, planner_max_daily_min FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]),
        query('SELECT widget_key, position, visible FROM user_widgets WHERE user_id = ? ORDER BY position ASC', [user.id]),
      ]);
      return {
        data: {
          preferences: prefs[0] || {},
          widgets: widgets.map((w) => ({ widget_key: w.widget_key, position: Number(w.position), visible: Boolean(w.visible) })),
          valid_widget_keys: WIDGET_KEYS,
        },
        links: [
          { label: 'Open Dashboard', to: '/dashboard' },
          { label: 'Open Settings', to: '/settings' },
        ],
      };
    },
  },
  {
    name: 'update_preferences',
    description: 'Update user preferences such as focus duration, daily focus target, currency, week start, or planner hours.',
    parameters: {
      type: 'object',
      properties: {
        currency: { type: 'string' },
        week_starts_on: { type: 'integer', description: '0=Sun..6=Sat' },
        pomodoro_focus_min: { type: 'integer' },
        short_break_min: { type: 'integer' },
        daily_focus_target_min: { type: 'integer' },
        planner_start_time: { type: 'string', description: 'HH:MM' },
        planner_end_time: { type: 'string', description: 'HH:MM' },
        planner_max_daily_min: { type: 'integer' },
      },
    },
    schema: z.object({
      currency: currencySchema.optional(),
      week_starts_on: z.number().int().min(0).max(6).optional(),
      pomodoro_focus_min: z.number().int().min(5).max(180).optional(),
      short_break_min: z.number().int().min(1).max(60).optional(),
      daily_focus_target_min: z.number().int().min(15).max(960).optional(),
      planner_start_time: timeSchema.optional(),
      planner_end_time: timeSchema.optional(),
      planner_max_daily_min: z.number().int().min(60).max(840).optional(),
    }).strict(),
    async run(args, user) {
      const [current] = await query('SELECT * FROM user_preferences WHERE user_id = ? LIMIT 1', [user.id]);
      if (!current) throw notFound('Preferences record not found');
      await pool.execute(
        `UPDATE user_preferences
         SET currency = ?, week_starts_on = ?, pomodoro_focus_min = ?, short_break_min = ?,
             daily_focus_target_min = ?, planner_start_time = ?, planner_end_time = ?, planner_max_daily_min = ?
         WHERE user_id = ?`,
        [
          args.currency ?? current.currency,
          args.week_starts_on ?? current.week_starts_on,
          args.pomodoro_focus_min ?? current.pomodoro_focus_min,
          args.short_break_min ?? current.short_break_min,
          args.daily_focus_target_min ?? current.daily_focus_target_min,
          args.planner_start_time ? `${args.planner_start_time}:00` : current.planner_start_time,
          args.planner_end_time ? `${args.planner_end_time}:00` : current.planner_end_time,
          args.planner_max_daily_min ?? current.planner_max_daily_min,
          user.id,
        ]
      );
      return {
        data: { updated: true, changes: args },
        mutatedPaths: ['/users/me', '/planner', '/dashboard'],
        links: [{ label: 'Open Settings', to: '/settings' }],
      };
    },
  },
  {
    name: 'update_dashboard_widgets',
    description: 'Show, hide, or reorder specific dashboard widgets by widget_key.',
    parameters: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              widget_key: { type: 'string', enum: WIDGET_KEYS },
              visible: { type: 'boolean' },
              position: { type: 'integer' },
            },
            required: ['widget_key', 'visible'],
          },
        },
      },
      required: ['updates'],
    },
    schema: z.object({
      updates: z.array(z.object({
        widget_key: z.enum(WIDGET_KEYS),
        visible: z.boolean(),
        position: z.number().int().min(0).max(50).optional(),
      }).strict()).min(1).max(WIDGET_KEYS.length),
    }).strict(),
    async run(args, user) {
      for (const u of args.updates) {
        const [exists] = await query('SELECT widget_key, position FROM user_widgets WHERE user_id = ? AND widget_key = ? LIMIT 1', [user.id, u.widget_key]);
        if (exists) {
          await pool.execute(
            'UPDATE user_widgets SET visible = ?, position = ? WHERE user_id = ? AND widget_key = ?',
            [u.visible ? 1 : 0, u.position ?? exists.position, user.id, u.widget_key]
          );
        } else {
          await pool.execute(
            'INSERT INTO user_widgets (user_id, widget_key, position, visible) VALUES (?, ?, ?, ?)',
            [user.id, u.widget_key, u.position ?? WIDGET_KEYS.indexOf(u.widget_key), u.visible ? 1 : 0]
          );
        }
      }
      return {
        data: { updated: true, updates: args.updates },
        mutatedPaths: ['/users/me/widgets', '/dashboard'],
        links: [{ label: 'View Dashboard', to: '/dashboard' }],
      };
    },
  },
];

export const ALL_TOOLS = [...CORE_TOOLS, ...EXTRA_TOOLS];
const TOOL_MAP = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));

export function getToolDeclarations() {
  return ALL_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    riskLevel: tool.riskLevel || null,
  }));
}

export function getGeminiToolDeclarations() {
  return ALL_TOOLS.map((tool) => {
    const declaration = {
      type: 'function',
      name: tool.name,
      description: tool.description,
    };
    const props = tool.parameters?.properties;
    if (props && typeof props === 'object' && Object.keys(props).length > 0) {
      declaration.parameters = tool.parameters;
    }
    return declaration;
  });
}

export function getToolCatalog() {
  return ALL_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    requires_confirmation: Boolean(tool.riskLevel),
    risk_level: tool.riskLevel || null,
  }));
}

/**
 * Validates and executes a tool call strictly within the authenticated user's scope.
 * Destructive, bulk, and financial mutations are NEVER executed directly; they create a
 * pending confirmation record for explicit user approval.
 */
export async function executeToolCall({
  toolName,
  rawArgs,
  user,
  conversationId,
  skipConfirmation = false,
}) {
  const tool = TOOL_MAP.get(toolName);
  if (!tool) {
    return {
      status: 'error',
      tool_name: String(toolName),
      error: `Unknown or unsupported tool "${toolName}".`,
      mutatedPaths: [],
      links: [],
    };
  }

  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    return {
      status: 'error',
      tool_name: tool.name,
      error: `Invalid input parameters: ${details}`,
      mutatedPaths: [],
      links: [],
    };
  }

  try {
    if (tool.riskLevel && !skipConfirmation) {
      const preview = tool.preview ? await tool.preview(parsed.data, user) : {
        summary: `Execute ${tool.name}`,
        impact: parsed.data,
      };
      const storedArgs = preview.resolvedArgs ?? parsed.data;
      const idempotencyKey = `cfm_${crypto.randomUUID()}`;
      const expiresAt = addMinutesUtcSql(15);
      const [insert] = await pool.execute(
        `INSERT INTO ai_pending_confirmations
           (user_id, conversation_id, tool_name, summary, args_json, impact_json, risk_level, status, idempotency_key, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        [
          user.id,
          conversationId,
          tool.name,
          String(preview.summary).slice(0, 500),
          JSON.stringify(storedArgs),
          JSON.stringify(preview.impact ?? null),
          tool.riskLevel,
          idempotencyKey,
          expiresAt,
        ]
      );
      const confirmation = {
        id: String(insert.insertId),
        tool_name: tool.name,
        summary: preview.summary,
        impact: preview.impact ?? null,
        risk_level: tool.riskLevel,
        status: 'pending',
        expires_at: expiresAt,
      };
      return {
        status: 'pending_confirmation',
        tool_name: tool.name,
        confirmation,
        data: { message: 'This action requires explicit user confirmation before executing.', confirmation },
        mutatedPaths: [],
        links: [],
      };
    }

    const result = await tool.run(parsed.data, user);
    return {
      status: 'completed',
      tool_name: tool.name,
      data: result?.data ?? {},
      mutatedPaths: result?.mutatedPaths || [],
      links: result?.links || [],
    };
  } catch (err) {
    return {
      status: 'error',
      tool_name: tool.name,
      error: err?.message || 'Action failed on the server.',
      code: err?.code || 'TOOL_ERROR',
      mutatedPaths: [],
      links: [],
    };
  }
}

export function serializeConfirmationRow(row) {
  const parse = (v) => {
    if (v == null) return null;
    if (typeof v === 'object') return v;
    try { return JSON.parse(v); } catch { return null; }
  };
  return {
    id: String(row.id),
    conversation_id: String(row.conversation_id),
    tool_name: row.tool_name,
    summary: row.summary,
    impact: parse(row.impact_json),
    risk_level: row.risk_level,
    status: row.status,
    result: parse(row.result_json),
    expires_at: row.expires_at,
    created_at: row.created_at,
    resolved_at: row.resolved_at,
  };
}
