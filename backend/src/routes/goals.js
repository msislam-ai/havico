import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { addDays, localDateInZone } from '../services/habits.js';
import { calculateGoalProgress, goalSelect, loadOwnedGoal, loadOwnedGoalMilestone } from '../services/goals.js';
import { asyncHandler, conflict, notFound } from '../utils/errors.js';
import { recordUserActivitySnapshot } from '../services/dashboardHistory.js';
import { processGoalCompletionReward, processGoalMilestoneReward } from '../services/rewards.js';

const router = Router();
router.use(requireAuth);

const STATUSES = ['active', 'paused', 'completed', 'abandoned'];
const GOAL_TYPES = ['short_term', 'long_term'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const PROGRESS_METHODS = ['manual', 'milestones'];
const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid date');
const optionalDate = z.union([z.literal(''), z.null(), dateSchema]).transform((value) => value || null);
const decimalSchema = z.string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/, 'Enter a value with up to 12 whole digits and 2 decimals');
const targetValueSchema = decimalSchema.refine((value) => Number(value) > 0, 'Progress target must be greater than zero');
const currentValueSchema = decimalSchema;
const optionalTargetValue = z.union([z.literal(''), z.null(), targetValueSchema]).transform((value) => value || null);
const optionalText = (max) => z.string().trim().max(max).nullable().or(z.literal('').transform(() => null));

const goalFields = {
  title: z.string().trim().min(1).max(200),
  description: optionalText(10000),
  category: optionalText(60),
  goal_type: z.enum(GOAL_TYPES),
  priority: z.enum(PRIORITIES),
  progress_method: z.enum(PROGRESS_METHODS),
  start_date: optionalDate,
  deadline: optionalDate,
  target_value: optionalTargetValue,
  unit: optionalText(30),
};

const createGoalSchema = z.object({
  ...goalFields,
  description: goalFields.description.optional().default(null),
  category: goalFields.category.optional().default(null),
  goal_type: goalFields.goal_type.default('short_term'),
  priority: goalFields.priority.default('medium'),
  progress_method: goalFields.progress_method.default('manual'),
  start_date: optionalDate.optional().default(null),
  deadline: optionalDate.optional().default(null),
  target_value: optionalTargetValue.optional().default(null),
  unit: goalFields.unit.optional().default(null),
  current_value: currentValueSchema.optional().default('0'),
  status: z.enum(['active', 'paused']).default('active'),
}).strict().superRefine((data, context) => {
  if (data.start_date && data.deadline && data.start_date > data.deadline) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['deadline'], message: 'Start date must be on or before target date' });
  }
  if (data.progress_method === 'manual' && !data.target_value) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['target_value'], message: 'A progress target is required for manual progress' });
  }
  if (data.target_value && Number(data.current_value) > Number(data.target_value)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['current_value'], message: 'Current progress cannot exceed the target' });
  }
});

const updateGoalSchema = z.object(goalFields).partial().strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');
const listQuerySchema = z.object({
  status: z.enum(STATUSES).optional(),
  goal_type: z.enum(GOAL_TYPES).optional(),
  q: z.string().trim().max(200).optional(),
  include_archived: z.enum(['true', 'false']).transform((value) => value === 'true').default('false'),
}).strict();
const statusSchema = z.object({ status: z.enum(STATUSES) }).strict();
const progressSchema = z.object({ current_value: currentValueSchema }).strict();
const milestoneCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  target_value: optionalTargetValue.optional().default(null),
  due_date: optionalDate.optional().default(null),
}).strict();
const milestoneUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  target_value: optionalTargetValue.optional(),
  due_date: optionalDate.optional(),
  completed: z.literal(true).optional(),
}).strict().refine(
  (data) => Object.keys(data).length > 0,
  'Provide at least one field to update'
);

async function listGoals(userId, where, params = [], orderBy = 'g.deadline IS NULL ASC, g.deadline ASC, g.updated_at DESC', limit = 200) {
  const rows = await query(
    `${goalSelect}
     WHERE g.user_id = ? AND ${where}
     ORDER BY ${orderBy}
     LIMIT ${toSqlLimit(limit, 200)}`,
    [userId, ...params]
  );
  return rows.map(calculateGoalProgress);
}

async function loadGoalDetail(userId, goalId) {
  const goal = await loadOwnedGoal(userId, goalId);
  const milestones = await query(
    `SELECT id, goal_id, title, CAST(target_value AS CHAR) AS target_value,
            due_date, completed_at, sort_order, created_at, updated_at
     FROM goal_milestones
     WHERE goal_id = ? AND user_id = ?
     ORDER BY completed_at IS NOT NULL ASC, due_date IS NULL ASC, due_date ASC, sort_order, id`,
    [goalId, userId]
  );
  return {
    goal,
    milestones: milestones.map((milestone) => ({ ...milestone, completed: Boolean(milestone.completed_at) })),
  };
}

async function assertWritableGoal(userId, goalId, executor = pool) {
  const goal = await loadOwnedGoal(userId, goalId, executor);
  if (goal.archived_at) throw conflict('Restore this goal before editing it');
  if (goal.status === 'completed') throw conflict('Completed goals are read-only');
  return goal;
}

router.get(
  '/widget',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const throughDate = addDays(today, 30);
    const [
      activeGoals,
      overdueGoals,
      upcomingMilestones,
      recentlyCompleted,
      [summary],
    ] = await Promise.all([
      listGoals(
        req.user.id,
        "g.status = 'active' AND g.archived_at IS NULL",
        [today],
        "CASE WHEN g.deadline IS NOT NULL AND g.deadline < ? THEN 0 ELSE 1 END ASC, FIELD(g.priority, 'urgent', 'high', 'medium', 'low'), g.deadline IS NULL ASC, g.deadline ASC, g.id ASC",
        5
      ),
      listGoals(
        req.user.id,
        "g.status = 'active' AND g.archived_at IS NULL AND g.deadline < ?",
        [today],
        "FIELD(g.priority, 'urgent', 'high', 'medium', 'low'), g.deadline ASC, g.id ASC",
        5
      ),
      query(
        `SELECT gm.id, gm.goal_id, g.title AS goal_title, gm.title, gm.due_date
         FROM goal_milestones gm
         JOIN goals g ON g.id = gm.goal_id AND g.user_id = gm.user_id
         WHERE gm.user_id = ? AND gm.completed_at IS NULL
           AND gm.due_date >= ? AND gm.due_date <= ?
           AND g.status = 'active' AND g.archived_at IS NULL
         ORDER BY gm.due_date ASC, gm.id ASC LIMIT 5`,
        [req.user.id, today, throughDate]
      ),
      listGoals(req.user.id, "g.status = 'completed' AND g.completed_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)", [], 'g.completed_at DESC', 5),
      query(
        `SELECT COUNT(*) AS active_count,
                ROUND(AVG(CASE
                  WHEN g.progress_method = 'milestones' THEN
                    CASE WHEN COALESCE(m.total_milestones, 0) = 0 THEN 0
                         ELSE 100 * m.completed_milestones / m.total_milestones END
                  WHEN g.target_value IS NULL OR g.target_value <= 0 THEN 0
                  ELSE LEAST(100, 100 * g.current_value / g.target_value)
                END)) AS overall_progress
         FROM goals g
         LEFT JOIN (
           SELECT user_id, goal_id, COUNT(*) AS total_milestones,
                  SUM(completed_at IS NOT NULL) AS completed_milestones
           FROM goal_milestones GROUP BY user_id, goal_id
         ) m ON m.goal_id = g.id AND m.user_id = g.user_id
         WHERE g.user_id = ? AND g.status = 'active' AND g.archived_at IS NULL`,
        [req.user.id]
      ),
    ]);

    res.json({
      today,
      active_count: Number(summary.active_count),
      overall_progress: Number(summary.overall_progress) || 0,
      active_goals: activeGoals,
      overdue_goals: overdueGoals,
      upcoming_milestones: upcomingMilestones,
      recently_completed: recentlyCompleted,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const { status, goal_type: goalType, q, include_archived: includeArchived } = parsed.data;
    const conditions = [];
    const params = [];
    if (!includeArchived) conditions.push('g.archived_at IS NULL');
    if (status) {
      conditions.push('g.status = ?');
      params.push(status);
    }
    if (goalType) {
      conditions.push('g.goal_type = ?');
      params.push(goalType);
    }
    if (q) {
      conditions.push('(g.title LIKE ? OR g.description LIKE ? OR g.category LIKE ?)');
      const term = `%${q}%`;
      params.push(term, term, term);
    }
    const goals = await listGoals(
      req.user.id,
      conditions.length ? conditions.join(' AND ') : '1 = 1',
      params
    );
    res.json({ goals });
  })
);

router.post(
  '/',
  validate(createGoalSchema),
  asyncHandler(async (req, res) => {
    const data = req.body;
    const [result] = await pool.execute(
      `INSERT INTO goals
        (user_id, title, description, category, goal_type, priority, progress_method, start_date,
         deadline, target_value, current_value, unit, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id, data.title, data.description, data.category, data.goal_type, data.priority,
        data.progress_method, data.start_date, data.deadline, data.target_value, data.current_value,
        data.unit, data.status,
      ]
    );
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(201).json({ goal: await loadOwnedGoal(req.user.id, String(result.insertId)) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    res.json(await loadGoalDetail(req.user.id, goalId));
  })
);

router.patch(
  '/:id',
  validate(updateGoalSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const current = await assertWritableGoal(req.user.id, goalId);
    const data = req.body;
    const startDate = data.start_date === undefined ? current.start_date : data.start_date;
    const deadline = data.deadline === undefined ? current.deadline : data.deadline;
    if (startDate && deadline && startDate > deadline) {
      throw conflict('Start date must be on or before target date');
    }
    const progressMethod = data.progress_method || current.progress_method;
    const targetValue = data.target_value === undefined ? current.target_value : data.target_value;
    if (progressMethod === 'manual' && (!targetValue || Number(targetValue) <= 0)) {
      throw conflict('A positive progress target is required for manual progress');
    }
    if (progressMethod === 'manual' && Number(current.current_value) > Number(targetValue)) {
      throw conflict('Progress target cannot be lower than current progress');
    }

    const columns = {
      title: 'title',
      description: 'description',
      category: 'category',
      goal_type: 'goal_type',
      priority: 'priority',
      progress_method: 'progress_method',
      start_date: 'start_date',
      deadline: 'deadline',
      target_value: 'target_value',
      unit: 'unit',
    };
    const entries = Object.entries(data).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    await pool.execute(
      `UPDATE goals SET ${assignments.join(', ')}
       WHERE id = ? AND user_id = ? AND archived_at IS NULL AND status <> 'completed'`,
      [...entries.map(([, value]) => value), goalId, req.user.id]
    );
    const updatedGoal = await loadOwnedGoal(req.user.id, goalId);
    if (updatedGoal.archived_at || updatedGoal.status === 'completed') {
      throw conflict('Completed or archived goals cannot be edited');
    }
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.json({ goal: updatedGoal });
  })
);

router.patch(
  '/:id/progress',
  validate(progressSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const goal = await assertWritableGoal(req.user.id, goalId);
    if (goal.progress_method !== 'manual') {
      throw conflict('Progress is calculated from milestones for this goal');
    }
    if (!goal.target_value || Number(req.body.current_value) > Number(goal.target_value)) {
      throw conflict('Current progress must be between zero and the goal target');
    }
    await pool.execute(
      `UPDATE goals SET current_value = ?
       WHERE id = ? AND user_id = ? AND archived_at IS NULL AND status <> 'completed'`,
      [req.body.current_value, goalId, req.user.id]
    );
    const updatedGoal = await loadOwnedGoal(req.user.id, goalId);
    if (updatedGoal.archived_at || updatedGoal.status === 'completed') {
      throw conflict('Completed or archived goals cannot be updated');
    }
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.json({ goal: updatedGoal });
  })
);

router.patch(
  '/:id/status',
  validate(statusSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const goal = await loadOwnedGoal(req.user.id, goalId);
    if (goal.archived_at) throw conflict('Restore this goal before changing its status');
    if (goal.status === 'completed' && req.body.status !== 'completed') {
      throw conflict('Completed goals cannot be reopened');
    }
    await pool.execute(
      `UPDATE goals
       SET status = ?,
           completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, UTC_TIMESTAMP()) ELSE NULL END
       WHERE id = ? AND user_id = ? AND archived_at IS NULL`,
      [req.body.status, req.body.status, goalId, req.user.id]
    );
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    const updatedGoal = await loadOwnedGoal(req.user.id, goalId);
    let rewards = null;
    if (updatedGoal.status === 'completed' && goal.status !== 'completed') {
      try {
        rewards = await processGoalCompletionReward(req.user.id, req.user.timezone, updatedGoal);
      } catch (err) {
        console.warn('[rewards] goal completion reward skipped:', err.message);
      }
    }
    res.json(rewards ? { goal: updatedGoal, rewards } : { goal: updatedGoal });
  })
);

router.post(
  '/:id/archive',
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const goal = await loadOwnedGoal(req.user.id, goalId);
    if (goal.status !== 'completed') throw conflict('Only completed goals can be archived');
    if (goal.archived_at) throw conflict('Goal is already archived');
    const [result] = await pool.execute(
      'UPDATE goals SET archived_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND status = ? AND archived_at IS NULL',
      [goalId, req.user.id, 'completed']
    );
    if (!result.affectedRows) throw conflict('Goal is already archived');
    res.json({ goal: await loadOwnedGoal(req.user.id, goalId) });
  })
);

router.post(
  '/:id/restore',
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const goal = await loadOwnedGoal(req.user.id, goalId);
    if (goal.status !== 'completed' || !goal.archived_at) throw conflict('Goal is not archived');
    const [result] = await pool.execute(
      'UPDATE goals SET archived_at = NULL WHERE id = ? AND user_id = ? AND status = ? AND archived_at IS NOT NULL',
      [goalId, req.user.id, 'completed']
    );
    if (!result.affectedRows) throw conflict('Goal is no longer archived');
    res.json({ goal: await loadOwnedGoal(req.user.id, goalId) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'DELETE FROM goals WHERE id = ? AND user_id = ?',
      [goalId, req.user.id]
    );
    if (!result.affectedRows) throw notFound('Goal not found');
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    res.status(204).end();
  })
);

router.post(
  '/:goalId/milestones',
  validate(milestoneCreateSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.goalId);
    await assertWritableGoal(req.user.id, goalId);
    const { title, target_value: targetValue, due_date: dueDate } = req.body;
    const [result] = await pool.execute(
      `INSERT INTO goal_milestones (user_id, goal_id, title, target_value, due_date)
       VALUES (?, ?, ?, ?, ?)`,
      [req.user.id, goalId, title, targetValue, dueDate]
    );
    res.status(201).json({
      milestone: await loadOwnedGoalMilestone(req.user.id, goalId, String(result.insertId)),
    });
  })
);

router.patch(
  '/:goalId/milestones/:milestoneId',
  validate(milestoneUpdateSchema),
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.goalId);
    const milestoneId = idSchema.parse(req.params.milestoneId);
    await assertWritableGoal(req.user.id, goalId);
    const current = await loadOwnedGoalMilestone(req.user.id, goalId, milestoneId);
    if (current.completed) throw conflict('Completed milestones are retained as history');
    const columns = { title: 'title', target_value: 'target_value', due_date: 'due_date' };
    const entries = Object.entries(req.body).filter(([key]) => columns[key]);
    const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
    const values = entries.map(([, value]) => value);
    if (req.body.completed) {
      assignments.push('completed_at = UTC_TIMESTAMP()');
    }
    await pool.execute(
      `UPDATE goal_milestones SET ${assignments.join(', ')}
       WHERE id = ? AND goal_id = ? AND user_id = ?`,
      [...values, milestoneId, goalId, req.user.id]
    );
    await recordUserActivitySnapshot(req.user.id, req.user.timezone);
    const updatedMilestone = await loadOwnedGoalMilestone(req.user.id, goalId, milestoneId);
    let rewards = null;
    if (updatedMilestone.completed && !current.completed) {
      try {
        const goal = await loadOwnedGoal(req.user.id, goalId);
        rewards = await processGoalMilestoneReward(req.user.id, req.user.timezone, goal, updatedMilestone);
      } catch (err) {
        console.warn('[rewards] goal milestone reward skipped:', err.message);
      }
    }
    res.json(rewards ? { milestone: updatedMilestone, rewards } : { milestone: updatedMilestone });
  })
);

router.delete(
  '/:goalId/milestones/:milestoneId',
  asyncHandler(async (req, res) => {
    const goalId = idSchema.parse(req.params.goalId);
    const milestoneId = idSchema.parse(req.params.milestoneId);
    await assertWritableGoal(req.user.id, goalId);
    const milestone = await loadOwnedGoalMilestone(req.user.id, goalId, milestoneId);
    if (milestone.completed) throw conflict('Completed milestones are retained as goal history');
    await pool.execute(
      'DELETE FROM goal_milestones WHERE id = ? AND goal_id = ? AND user_id = ?',
      [milestoneId, goalId, req.user.id]
    );
    res.status(204).end();
  })
);

export default router;
