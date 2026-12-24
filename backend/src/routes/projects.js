import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { addDays, localDateInZone } from '../services/habits.js';
import { assertOwnedProject, recordProjectActivity } from '../services/projects.js';
import { asyncHandler, conflict, notFound } from '../utils/errors.js';
import { recordUserActivitySnapshot } from '../services/dashboardHistory.js';
import { processProjectCompletionReward } from '../services/rewards.js';

const router = Router();
router.use(requireAuth);

const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed'];
const ALL_PROJECT_STATUSES = [...PROJECT_STATUSES, 'archived'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');
const optionalDate = z.union([z.literal(''), z.null(), dateSchema]).transform((value) => value || null);
const optionalText = (max) => z.string().trim().max(max).nullable().or(z.literal('').transform(() => null));
const colorSchema = z
  .string()
  .regex(/^#(?:[\da-fA-F]{3}|[\da-fA-F]{6}|[\da-fA-F]{8})$/, 'Use a 3, 6, or 8 digit hex color')
  .nullable()
  .or(z.literal('').transform(() => null));

const projectFields = {
  name: z.string().trim().min(1).max(160),
  description: optionalText(10000),
  start_date: optionalDate,
  deadline: optionalDate,
  status: z.enum(PROJECT_STATUSES),
  priority: z.enum(PRIORITIES),
  category: optionalText(60),
  color: colorSchema,
};

const createProjectSchema = z.object({
  ...projectFields,
  description: projectFields.description.optional().default(null),
  start_date: optionalDate.optional().default(null),
  deadline: optionalDate.optional().default(null),
  status: projectFields.status.default('planning'),
  priority: projectFields.priority.default('medium'),
  category: projectFields.category.optional().default(null),
  color: colorSchema.optional().default(null),
}).strict().refine(
  ({ start_date, deadline }) => !start_date || !deadline || start_date <= deadline,
  { message: 'Start date must be on or before the deadline', path: ['deadline'] }
);

const updateProjectSchema = z.object(projectFields).partial().strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');
const listQuerySchema = z.object({
  include_archived: z.enum(['true', 'false']).transform((value) => value === 'true').default('false'),
  status: z.enum(ALL_PROJECT_STATUSES).optional(),
}).strict();

const milestoneCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  due_date: optionalDate.optional().default(null),
}).strict();
const milestoneUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  due_date: optionalDate.optional(),
  completed: z.boolean().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');

const projectSelect = `SELECT p.id, p.name, p.description, p.start_date, p.category, p.status, p.priority,
                              p.color, p.deadline, p.created_at, p.updated_at,
                              COUNT(t.id) AS task_count,
                              COALESCE(SUM(t.status = 'completed'), 0) AS completed_tasks,
                              CASE WHEN COUNT(t.id) = 0 THEN 0
                                   ELSE ROUND(100 * SUM(t.status = 'completed') / COUNT(t.id))
                              END AS progress_percent
                       FROM projects p
                       LEFT JOIN tasks t ON t.project_id = p.id AND t.user_id = p.user_id`;

export function projectProgress(totalTasks, completedTasks) {
  return totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
}

export async function loadOwnedProject(userId, projectId, executor = pool) {
  const [rows] = await executor.execute(
    `${projectSelect} WHERE p.id = ? AND p.user_id = ? GROUP BY p.id LIMIT 1`,
    [projectId, userId]
  );
  if (!rows[0]) throw notFound('Project not found');
  return rows[0];
}

function publicTask(task) {
  return { ...task, status: task.status === 'todo' ? 'pending' : task.status };
}

async function loadProjectDetail(userId, projectId) {
  const project = await loadOwnedProject(userId, projectId);
  const [tasks, milestones, activity] = await Promise.all([
    query(
      `SELECT id, project_id, title, description, status, priority, category, due_date,
              completed_at, created_at, updated_at
       FROM tasks WHERE user_id = ? AND project_id = ?
       ORDER BY status = 'completed' ASC, due_date IS NULL ASC, due_date ASC, created_at DESC`,
      [userId, projectId]
    ),
    query(
      `SELECT id, title, due_date, completed_at, sort_order, created_at, updated_at
       FROM project_milestones WHERE user_id = ? AND project_id = ?
       ORDER BY completed_at IS NOT NULL ASC, due_date IS NULL ASC, due_date ASC, sort_order, id`,
      [userId, projectId]
    ),
    query(
      `SELECT id, action, summary, created_at
       FROM project_activity WHERE user_id = ? AND project_id = ?
       ORDER BY created_at DESC, id DESC LIMIT 50`,
      [userId, projectId]
    ),
  ]);
  const subtasks = tasks.length
    ? await query(
        `SELECT s.id, s.task_id, s.title, s.done, s.sort_order, s.created_at, s.updated_at
         FROM subtasks s JOIN tasks t ON t.id = s.task_id
         WHERE s.user_id = ? AND t.user_id = ? AND t.project_id = ?
         ORDER BY s.sort_order, s.id`,
        [userId, userId, projectId]
      )
    : [];
  const subtasksByTask = new Map();
  for (const subtask of subtasks) {
    const key = String(subtask.task_id);
    if (!subtasksByTask.has(key)) subtasksByTask.set(key, []);
    subtasksByTask.get(key).push({ ...subtask, done: !!subtask.done });
  }
  return {
    project,
    tasks: tasks.map((task) => publicTask({ ...task, subtasks: subtasksByTask.get(String(task.id)) || [] })),
    milestones: milestones.map((milestone) => ({ ...milestone, completed: !!milestone.completed_at })),
    activity,
  };
}

async function listProjects(userId, where, params, order, limit) {
  return query(
    `${projectSelect} WHERE p.user_id = ? AND ${where}
     GROUP BY p.id ORDER BY ${order} LIMIT ${toSqlLimit(limit, 50)}`,
    [userId, ...params]
  );
}

async function loadOwnedMilestone(userId, projectId, milestoneId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT id, user_id, project_id, title, due_date, completed_at, sort_order, created_at, updated_at
     FROM project_milestones WHERE id = ? AND project_id = ? AND user_id = ? LIMIT 1`,
    [milestoneId, projectId, userId]
  );
  if (!rows[0]) throw notFound('Milestone not found');
  return rows[0];
}

router.get(
  '/widget',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const throughDate = addDays(today, 30);
    const [activeProjects, overdueProjects, upcomingDeadlines, recentlyUpdated] = await Promise.all([
      listProjects(
        req.user.id,
        "p.status IN ('planning','active','on_hold')",
        [today],
        "CASE WHEN p.deadline IS NOT NULL AND p.deadline < ? THEN 0 ELSE 1 END ASC, FIELD(p.priority, 'urgent', 'high', 'medium', 'low'), FIELD(p.status, 'active', 'planning', 'on_hold'), p.deadline IS NULL ASC, p.deadline ASC, p.id ASC",
        5
      ),
      listProjects(
        req.user.id,
        "p.status IN ('planning','active','on_hold') AND p.deadline < ?",
        [today],
        "FIELD(p.priority, 'urgent', 'high', 'medium', 'low'), p.deadline ASC, p.id ASC",
        5
      ),
      listProjects(
        req.user.id,
        "p.status IN ('planning','active','on_hold') AND p.deadline >= ? AND p.deadline <= ?",
        [today, throughDate],
        "p.deadline ASC, FIELD(p.priority, 'urgent', 'high', 'medium', 'low'), p.id ASC",
        5
      ),
      listProjects(
        req.user.id,
        "p.status <> 'archived'",
        [],
        'p.updated_at DESC, p.id DESC',
        5
      ),
    ]);
    res.json({
      today,
      active_projects: activeProjects,
      overdue_projects: overdueProjects,
      upcoming_deadlines: upcomingDeadlines,
      recently_updated: recentlyUpdated,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { include_archived, status } = parsed.data;
    const conditions = [];
    const params = [];
    if (status) {
      conditions.push('p.status = ?');
      params.push(status);
    } else if (!include_archived) {
      conditions.push("p.status <> 'archived'");
    }
    const where = conditions.length ? conditions.join(' AND ') : '1 = 1';
    const projects = await listProjects(req.user.id, where, params, 'p.updated_at DESC, p.id DESC', 200);
    res.json({ projects });
  })
);

router.post(
  '/',
  validate(createProjectSchema),
  asyncHandler(async (req, res) => {
    const data = req.body;
    const connection = await pool.getConnection();
    let projectId;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        `INSERT INTO projects (user_id, name, description, start_date, status, priority, category, color, deadline)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id, data.name, data.description, data.start_date, data.status,
          data.priority, data.category, data.color, data.deadline,
        ]
      );
      projectId = String(result.insertId);
      await recordProjectActivity(connection, req.user.id, projectId, 'project_created', `Project created: ${data.name}`);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(201).json({ project: await loadOwnedProject(req.user.id, projectId) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.id);
    res.json(await loadProjectDetail(req.user.id, projectId));
  })
);

router.patch(
  '/:id',
  validate(updateProjectSchema),
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.id);
    const current = await loadOwnedProject(req.user.id, projectId);
    const data = req.body;
    if (current.status === 'archived' && data.status !== undefined) {
      throw conflict('Restore this project before changing its status');
    }
    const startDate = data.start_date === undefined ? current.start_date : data.start_date;
    const deadline = data.deadline === undefined ? current.deadline : data.deadline;
    if (startDate && deadline && startDate > deadline) {
      throw conflict('Start date must be on or before the deadline');
    }
    const columns = {
      name: 'name',
      description: 'description',
      start_date: 'start_date',
      deadline: 'deadline',
      status: 'status',
      priority: 'priority',
      category: 'category',
      color: 'color',
    };
    const entries = Object.entries(data).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        `UPDATE projects SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
        [...entries.map(([, value]) => value), projectId, req.user.id]
      );
      if (!result.affectedRows) throw notFound('Project not found');
      await recordProjectActivity(connection, req.user.id, projectId, 'project_updated', `Project updated: ${data.name || current.name}`);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    const updatedProject = await loadOwnedProject(req.user.id, projectId);
    let rewards = null;
    if (updatedProject.status === 'completed' && current.status !== 'completed') {
      try {
        rewards = await processProjectCompletionReward(req.user.id, req.user.timezone, updatedProject);
      } catch (err) {
        console.warn('[rewards] project completion reward skipped:', err.message);
      }
    }
    res.json(rewards ? { project: updatedProject, rewards } : { project: updatedProject });
  })
);

router.post(
  '/:id/archive',
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const project = await assertOwnedProject(connection, req.user.id, projectId);
      if (project.status === 'archived') throw conflict('Project is already archived');
      await connection.execute(
        `UPDATE projects SET status_before_archive = status, status = 'archived'
         WHERE id = ? AND user_id = ?`,
        [projectId, req.user.id]
      );
      await recordProjectActivity(connection, req.user.id, projectId, 'project_archived', 'Project archived');
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ project: await loadOwnedProject(req.user.id, projectId) });
  })
);

router.post(
  '/:id/restore',
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        'SELECT status FROM projects WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
        [projectId, req.user.id]
      );
      if (!rows[0]) throw notFound('Project not found');
      if (rows[0].status !== 'archived') throw conflict('Project is not archived');
      await connection.execute(
        `UPDATE projects
         SET status = COALESCE(status_before_archive, 'active'), status_before_archive = NULL
         WHERE id = ? AND user_id = ?`,
        [projectId, req.user.id]
      );
      await recordProjectActivity(connection, req.user.id, projectId, 'project_restored', 'Project restored');
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ project: await loadOwnedProject(req.user.id, projectId) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'DELETE FROM projects WHERE id = ? AND user_id = ?',
      [projectId, req.user.id]
    );
    if (!result.affectedRows) throw notFound('Project not found');
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(204).end();
  })
);

router.post(
  '/:projectId/milestones',
  validate(milestoneCreateSchema),
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.projectId);
    const { title, due_date } = req.body;
    const connection = await pool.getConnection();
    let milestoneId;
    try {
      await connection.beginTransaction();
      await assertOwnedProject(connection, req.user.id, projectId, { allowArchived: false });
      const [result] = await connection.execute(
        `INSERT INTO project_milestones (user_id, project_id, title, due_date)
         VALUES (?, ?, ?, ?)`,
        [req.user.id, projectId, title, due_date]
      );
      milestoneId = String(result.insertId);
      await recordProjectActivity(connection, req.user.id, projectId, 'milestone_created', `Milestone added: ${title}`);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.status(201).json({ milestone: await loadOwnedMilestone(req.user.id, projectId, milestoneId) });
  })
);

router.patch(
  '/:projectId/milestones/:milestoneId',
  validate(milestoneUpdateSchema),
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.projectId);
    const milestoneId = idSchema.parse(req.params.milestoneId);
    const data = req.body;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await assertOwnedProject(connection, req.user.id, projectId, { allowArchived: false });
      const current = await loadOwnedMilestone(req.user.id, projectId, milestoneId, connection);
      const columns = { title: 'title', due_date: 'due_date' };
      const entries = Object.entries(data).filter(([key]) => columns[key]);
      const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
      const values = entries.map(([, value]) => value);
      let action = 'milestone_updated';
      if (data.completed !== undefined) {
        assignments.push("completed_at = CASE WHEN ? = 1 THEN COALESCE(completed_at, UTC_TIMESTAMP()) ELSE NULL END");
        values.push(data.completed ? 1 : 0);
        if (data.completed && !current.completed_at) action = 'milestone_completed';
      }
      await connection.execute(
        `UPDATE project_milestones SET ${assignments.join(', ')}
         WHERE id = ? AND project_id = ? AND user_id = ?`,
        [...values, milestoneId, projectId, req.user.id]
      );
      await recordProjectActivity(
        connection,
        req.user.id,
        projectId,
        action,
        action === 'milestone_completed' ? `Milestone completed: ${data.title || current.title}` : `Milestone updated: ${data.title || current.title}`
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ milestone: await loadOwnedMilestone(req.user.id, projectId, milestoneId) });
  })
);

router.delete(
  '/:projectId/milestones/:milestoneId',
  asyncHandler(async (req, res) => {
    const projectId = idSchema.parse(req.params.projectId);
    const milestoneId = idSchema.parse(req.params.milestoneId);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await assertOwnedProject(connection, req.user.id, projectId, { allowArchived: false });
      const milestone = await loadOwnedMilestone(req.user.id, projectId, milestoneId, connection);
      await connection.execute(
        'DELETE FROM project_milestones WHERE id = ? AND project_id = ? AND user_id = ?',
        [milestoneId, projectId, req.user.id]
      );
      await recordProjectActivity(connection, req.user.id, projectId, 'milestone_deleted', `Milestone deleted: ${milestone.title}`);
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

export default router;
