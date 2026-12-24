import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { assertOwnedProject, recordProjectActivity } from '../services/projects.js';
import { recordUserActivitySnapshot } from '../services/dashboardHistory.js';
import { processTaskCompletionReward } from '../services/rewards.js';
import { asyncHandler, notFound } from '../utils/errors.js';

const router = Router();
router.use(requireAuth);

const STATUSES = ['pending', 'in_progress', 'in_review', 'completed'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const dateValue = z
  .union([
    z.literal(''),
    z.null(),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    }, 'Enter a valid date'),
  ])
  .transform((value) => value || null);
const projectIdValue = z
  .union([z.literal(''), z.null(), z.string().regex(/^[1-9]\d{0,19}$/)])
  .transform((value) => value || null);

const taskFields = {
  title: z.string().trim().min(1).max(255),
  description: z.string().trim().max(10000).nullable().or(z.literal('')).transform((value) => value || null),
  priority: z.enum(PRIORITIES),
  status: z.enum(STATUSES),
  due_date: dateValue,
  estimated_min: z.number().int().min(5).max(1440).nullable(),
  category: z.string().trim().max(60).nullable().or(z.literal('')).transform((value) => value || null),
  project_id: projectIdValue,
};

const createTaskSchema = z
  .object({
    ...taskFields,
    description: taskFields.description.optional(),
    priority: taskFields.priority.default('medium'),
    status: taskFields.status.default('pending'),
    due_date: dateValue.optional(),
    estimated_min: taskFields.estimated_min.optional().default(null),
    category: taskFields.category.optional(),
    project_id: projectIdValue.optional().default(null),
  })
  .strict();

const updateTaskSchema = z
  .object(taskFields)
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

const statusSchema = z.object({ status: z.enum(STATUSES) }).strict();
const listQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    status: z.enum(STATUSES).optional(),
    priority: z.enum(PRIORITIES).optional(),
    sort: z.enum(['due_asc', 'due_desc', 'priority', 'created_desc']).default('due_asc'),
    project_id: z.union([z.literal('unassigned'), z.string().regex(/^[1-9]\d{0,19}$/)]).optional(),
  })
  .strict();

const taskIdSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid task ID');
const subtaskCreateSchema = z.object({ title: z.string().trim().min(1).max(255) }).strict();
const subtaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  done: z.boolean().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

function dbStatus(status) {
  return status === 'pending' ? 'todo' : status;
}

function publicTask(task) {
  return { ...task, status: task.status === 'todo' ? 'pending' : task.status };
}

function localDate(timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export async function loadOwnedTask(userId, taskId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT t.*, p.name AS project_name,
            (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.user_id = t.user_id) AS subtask_total,
            (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.user_id = t.user_id AND s.done = 1) AS subtask_done
     FROM tasks t
     LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
     WHERE t.id = ? AND t.user_id = ? LIMIT 1`,
    [taskId, userId]
  );
  if (!rows[0]) throw notFound('Task not found');
  return publicTask(rows[0]);
}

async function updateTask(userId, taskId, data) {
  const current = await loadOwnedTask(userId, taskId);
  const oldProjectId = current.project_id == null ? null : String(current.project_id);
  const nextProjectId = data.project_id === undefined
    ? oldProjectId
    : data.project_id == null ? null : String(data.project_id);
  const projectChanged = oldProjectId !== nextProjectId;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (projectChanged && nextProjectId) {
      await assertOwnedProject(connection, userId, nextProjectId, { allowArchived: false });
    }
    const columns = {
      title: 'title',
      description: 'description',
      priority: 'priority',
      status: 'status',
      due_date: 'due_date',
      category: 'category',
      estimated_min: 'estimated_min',
      project_id: 'project_id',
    };
    const entries = Object.entries(data).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    const values = entries.map(([key, value]) => (key === 'status' ? dbStatus(value) : value));

    if (data.status !== undefined) {
      assignments.push("completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, UTC_TIMESTAMP()) ELSE NULL END");
      values.push(data.status);
    }

    const [result] = await connection.execute(
      `UPDATE tasks SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
      [...values, taskId, userId]
    );
    if (!result.affectedRows) throw notFound('Task not found');
    if (projectChanged) {
      if (oldProjectId) {
        await recordProjectActivity(connection, userId, oldProjectId, 'task_unassigned', `Task moved out: ${current.title}`);
      }
      if (nextProjectId) {
        await recordProjectActivity(connection, userId, nextProjectId, 'task_assigned', `Task assigned: ${data.title || current.title}`);
      }
    } else if (nextProjectId) {
      const completedNow = data.status === 'completed' && current.status !== 'completed';
      await recordProjectActivity(
        connection,
        userId,
        nextProjectId,
        completedNow ? 'task_completed' : 'task_updated',
        completedNow ? `Task completed: ${data.title || current.title}` : `Task updated: ${data.title || current.title}`
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return loadOwnedTask(userId, taskId);
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { q, status, priority, sort, project_id: projectId } = parsed.data;
    const clauses = ['t.user_id = ?'];
    const params = [req.user.id];

    if (q) {
      clauses.push('(t.title LIKE ? OR t.description LIKE ? OR t.category LIKE ?)');
      const term = `%${q}%`;
      params.push(term, term, term);
    }
    if (status) {
      clauses.push('t.status = ?');
      params.push(dbStatus(status));
    }
    if (priority) {
      clauses.push('t.priority = ?');
      params.push(priority);
    }
    if (projectId === 'unassigned') {
      clauses.push('t.project_id IS NULL');
    } else if (projectId) {
      clauses.push('t.project_id = ?');
      params.push(projectId);
    }

    const ordering = {
      due_asc: 't.due_date IS NULL ASC, t.due_date ASC, t.created_at DESC',
      due_desc: 't.due_date IS NULL ASC, t.due_date DESC, t.created_at DESC',
      priority: "FIELD(t.priority, 'urgent', 'high', 'medium', 'low'), t.due_date IS NULL ASC, t.due_date ASC",
      created_desc: 't.created_at DESC',
    }[sort];

    const tasks = await query(
      `SELECT t.*, p.name AS project_name,
              COALESCE(s.subtask_total, 0) AS subtask_total,
                COALESCE(s.subtask_done, 0) AS subtask_done
       FROM tasks t
       LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
       LEFT JOIN (
         SELECT task_id, COUNT(*) AS subtask_total, SUM(done = 1) AS subtask_done
         FROM subtasks WHERE user_id = ? GROUP BY task_id
       ) s ON s.task_id = t.id
       WHERE ${clauses.join(' AND ')} ORDER BY ${ordering}`,
      [req.user.id, ...params]
    );
    res.json({ tasks: tasks.map(publicTask) });
  })
);

const PRIORITY_SCORE = { urgent: 40, high: 30, medium: 20, low: 10 };
const STATUS_SCORE = { in_progress: 6, in_review: 4, pending: 0, todo: 0, completed: 0 };

function dayDiff(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00.000Z`);
  const to = Date.parse(`${toDate}T00:00:00.000Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86400000);
}

export function taskPriorityScore(task, today) {
  const status = task.status === 'todo' ? 'pending' : task.status;
  if (status === 'completed') return -1000;
  let score = (PRIORITY_SCORE[task.priority] || 10) + (STATUS_SCORE[status] || 0);
  if (task.due_date) {
    if (task.due_date < today) {
      const daysOverdue = Math.min(20, Math.max(1, dayDiff(task.due_date, today)));
      score += 50 + daysOverdue;
    } else if (task.due_date === today) {
      score += 25;
    }
  }
  return score;
}

export function rankTasks(tasks, today) {
  return [...tasks].sort((a, b) => {
    const aDone = a.status === 'completed' ? 1 : 0;
    const bDone = b.status === 'completed' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    const scoreDiff = taskPriorityScore(b, today) - taskPriorityScore(a, today);
    if (scoreDiff !== 0) return scoreDiff;
    const aDue = a.due_date || '9999-12-31';
    const bDue = b.due_date || '9999-12-31';
    if (aDue !== bDue) return aDue.localeCompare(bDue);
    return Number(a.id) - Number(b.id);
  });
}

router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const today = localDate(req.user.timezone);
    const throughDate = addDays(today, 7);
    const [counts] = await query(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(status = 'completed'), 0) AS completed,
         COALESCE(SUM(status <> 'completed'), 0) AS remaining,
         COALESCE(SUM(due_date = ?), 0) AS today_total,
         COALESCE(SUM(due_date = ? AND status = 'completed'), 0) AS today_completed,
         COALESCE(SUM(due_date = ? AND status <> 'completed'), 0) AS today_remaining,
         COALESCE(SUM(due_date < ? AND status <> 'completed'), 0) AS overdue
       FROM tasks WHERE user_id = ?`,
      [today, today, today, today, req.user.id]
    );
    const [candidateTodayTasks, overdueTasks, upcomingDeadlines, recentActivity] = await Promise.all([
      query(
        `SELECT * FROM tasks
         WHERE user_id = ? AND (due_date = ? OR (due_date < ? AND status <> 'completed'))
         ORDER BY status = 'completed' ASC, due_date ASC, FIELD(priority, 'urgent', 'high', 'medium', 'low'), id ASC
         LIMIT 30`,
        [req.user.id, today, today]
      ),
      query(
        `SELECT id, title, priority, status, due_date, category, project_id, updated_at, created_at FROM tasks
         WHERE user_id = ? AND due_date < ? AND status <> 'completed'
         ORDER BY FIELD(priority, 'urgent', 'high', 'medium', 'low'), due_date ASC, id ASC
         LIMIT 5`,
        [req.user.id, today]
      ),
      query(
        `SELECT id, title, priority, status, due_date FROM tasks
         WHERE user_id = ? AND due_date > ? AND due_date <= ? AND status <> 'completed'
         ORDER BY due_date ASC, FIELD(priority, 'urgent', 'high', 'medium', 'low'), id ASC
         LIMIT 5`,
        [req.user.id, today, throughDate]
      ),
      query(
        `SELECT id, title, priority, status, due_date, created_at, updated_at, completed_at FROM tasks
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 5`,
        [req.user.id]
      ),
    ]);
    const rankedToday = rankTasks(candidateTodayTasks.map(publicTask), today).slice(0, 5);

    res.json({
      total: Number(counts.total),
      completed: Number(counts.completed),
      remaining: Number(counts.remaining),
      overdue: Number(counts.overdue),
      today: {
        date: today,
        total: Number(counts.today_total),
        completed: Number(counts.today_completed),
        remaining: Number(counts.today_remaining),
        tasks: rankedToday,
      },
      overdue_tasks: overdueTasks.map(publicTask),
      upcoming_deadlines: upcomingDeadlines.map(publicTask),
      recent_activity: recentActivity.map(publicTask),
    });
  })
);

router.post(
  '/',
  validate(createTaskSchema),
  asyncHandler(async (req, res) => {
    const {
      title, description = null, priority, status, due_date = null, estimated_min = null, category = null, project_id: projectId,
    } = req.body;
    const connection = await pool.getConnection();
    let taskId;
    try {
      await connection.beginTransaction();
      if (projectId) await assertOwnedProject(connection, req.user.id, projectId, { allowArchived: false });
      const [result] = await connection.execute(
        `INSERT INTO tasks (user_id, project_id, title, description, priority, status, due_date, estimated_min, category, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? = 'completed', UTC_TIMESTAMP(), NULL))`,
        [req.user.id, projectId, title, description, priority, dbStatus(status), due_date, estimated_min, category, status]
      );
      taskId = String(result.insertId);
      if (projectId) {
        await recordProjectActivity(connection, req.user.id, projectId, 'task_created', `Task added: ${title}`);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    const createdTask = await loadOwnedTask(req.user.id, taskId);
    let rewards = null;
    if (createdTask.status === 'completed') {
      try {
        rewards = await processTaskCompletionReward(req.user.id, req.user.timezone, createdTask);
      } catch (err) {
        console.warn('[rewards] task create reward skipped:', err.message);
      }
    }
    res.status(201).json(rewards ? { task: createdTask, rewards } : { task: createdTask });
  })
);

router.get(
  '/:id/subtasks',
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    await loadOwnedTask(req.user.id, taskId);
    const subtasks = await query(
      `SELECT id, task_id, title, done, sort_order, created_at, updated_at
       FROM subtasks WHERE task_id = ? AND user_id = ? ORDER BY sort_order, id`,
      [taskId, req.user.id]
    );
    res.json({ subtasks: subtasks.map((subtask) => ({ ...subtask, done: !!subtask.done })) });
  })
);

router.post(
  '/:id/subtasks',
  validate(subtaskCreateSchema),
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    const connection = await pool.getConnection();
    let subtaskId;
    try {
      await connection.beginTransaction();
      const task = await loadOwnedTask(req.user.id, taskId, connection);
      const [result] = await connection.execute(
        'INSERT INTO subtasks (user_id, task_id, title) VALUES (?, ?, ?)',
        [req.user.id, taskId, req.body.title]
      );
      subtaskId = String(result.insertId);
      if (task.project_id) {
        await recordProjectActivity(connection, req.user.id, task.project_id, 'subtask_created', `Subtask added: ${req.body.title}`);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const [rows] = await pool.execute(
      `SELECT id, task_id, title, done, sort_order, created_at, updated_at
       FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ?`,
      [subtaskId, taskId, req.user.id]
    );
    res.status(201).json({ subtask: { ...rows[0], done: !!rows[0].done } });
  })
);

router.patch(
  '/:id/subtasks/:subtaskId',
  validate(subtaskUpdateSchema),
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    const subtaskId = taskIdSchema.parse(req.params.subtaskId);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const task = await loadOwnedTask(req.user.id, taskId, connection);
      const [rows] = await connection.execute(
        'SELECT id, title FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ? LIMIT 1',
        [subtaskId, taskId, req.user.id]
      );
      if (!rows[0]) throw notFound('Subtask not found');
      const entries = Object.entries(req.body);
      const assignments = entries.map(([key]) => key === 'done' ? '`done` = ?' : '`title` = ?');
      const values = entries.map(([key, value]) => (key === 'done' ? (value ? 1 : 0) : value));
      await connection.execute(
        `UPDATE subtasks SET ${assignments.join(', ')} WHERE id = ? AND task_id = ? AND user_id = ?`,
        [...values, subtaskId, taskId, req.user.id]
      );
      if (task.project_id) {
        await recordProjectActivity(connection, req.user.id, task.project_id, 'subtask_updated', `Subtask updated: ${req.body.title || rows[0].title}`);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const [rows] = await pool.execute(
      `SELECT id, task_id, title, done, sort_order, created_at, updated_at
       FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ?`,
      [subtaskId, taskId, req.user.id]
    );
    res.json({ subtask: { ...rows[0], done: !!rows[0].done } });
  })
);

router.delete(
  '/:id/subtasks/:subtaskId',
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    const subtaskId = taskIdSchema.parse(req.params.subtaskId);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const task = await loadOwnedTask(req.user.id, taskId, connection);
      const [rows] = await connection.execute(
        'SELECT title FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ? LIMIT 1',
        [subtaskId, taskId, req.user.id]
      );
      if (!rows[0]) throw notFound('Subtask not found');
      await connection.execute(
        'DELETE FROM subtasks WHERE id = ? AND task_id = ? AND user_id = ?',
        [subtaskId, taskId, req.user.id]
      );
      if (task.project_id) {
        await recordProjectActivity(connection, req.user.id, task.project_id, 'subtask_deleted', `Subtask deleted: ${rows[0].title}`);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.status(204).end();
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    res.json({ task: await loadOwnedTask(req.user.id, taskId) });
  })
);

router.patch(
  '/:id/status',
  validate(statusSchema),
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    const previous = await loadOwnedTask(req.user.id, taskId);
    const task = await updateTask(req.user.id, taskId, req.body);
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    let rewards = null;
    if (task.status === 'completed' && previous.status !== 'completed') {
      try {
        rewards = await processTaskCompletionReward(req.user.id, req.user.timezone, task);
      } catch (err) {
        console.warn('[rewards] task status reward skipped:', err.message);
      }
    }
    res.json(rewards ? { task, rewards } : { task });
  })
);

router.patch(
  '/:id',
  validate(updateTaskSchema),
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    const previous = await loadOwnedTask(req.user.id, taskId);
    const task = await updateTask(req.user.id, taskId, req.body);
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    let rewards = null;
    if (task.status === 'completed' && previous.status !== 'completed') {
      try {
        rewards = await processTaskCompletionReward(req.user.id, req.user.timezone, task);
      } catch (err) {
        console.warn('[rewards] task update reward skipped:', err.message);
      }
    }
    res.json(rewards ? { task, rewards } : { task });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const taskId = taskIdSchema.parse(req.params.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const task = await loadOwnedTask(req.user.id, taskId, connection);
      const [result] = await connection.execute(
        'DELETE FROM tasks WHERE id = ? AND user_id = ?',
        [taskId, req.user.id]
      );
      if (!result.affectedRows) throw notFound('Task not found');
      if (task.project_id) {
        await recordProjectActivity(connection, req.user.id, task.project_id, 'task_deleted', `Task deleted: ${task.title}`);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(204).end();
  })
);

export default router;
