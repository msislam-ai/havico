import { pool } from '../config/db.js';
import { notFound } from '../utils/errors.js';

export const goalSelect = `
  SELECT g.id, g.title, g.description, g.category, g.goal_type, g.priority,
         g.progress_method, g.start_date, g.deadline,
         CAST(g.target_value AS CHAR) AS target_value,
         CAST(g.current_value AS CHAR) AS current_value,
         g.unit, g.status, g.completed_at, g.archived_at, g.created_at, g.updated_at,
         COALESCE(m.total_milestones, 0) AS total_milestones,
         COALESCE(m.completed_milestones, 0) AS completed_milestones
  FROM goals g
  LEFT JOIN (
    SELECT user_id, goal_id, COUNT(*) AS total_milestones,
           SUM(completed_at IS NOT NULL) AS completed_milestones
    FROM goal_milestones
    GROUP BY user_id, goal_id
  ) m ON m.goal_id = g.id AND m.user_id = g.user_id
`;

export function calculateGoalProgress(goal) {
  const totalMilestones = Number(goal.total_milestones) || 0;
  const completedMilestones = Number(goal.completed_milestones) || 0;
  const progressPercent = goal.progress_method === 'milestones'
    ? totalMilestones === 0 ? 0 : Math.round((completedMilestones / totalMilestones) * 100)
    : Number(goal.target_value) > 0
      ? Math.min(100, Math.round((Number(goal.current_value || 0) / Number(goal.target_value)) * 100))
      : 0;

  return {
    ...goal,
    total_milestones: totalMilestones,
    completed_milestones: completedMilestones,
    progress_percent: progressPercent,
  };
}

export async function loadOwnedGoal(userId, goalId, executor = pool) {
  const [rows] = await executor.execute(
    `${goalSelect} WHERE g.id = ? AND g.user_id = ? LIMIT 1`,
    [goalId, userId]
  );
  if (!rows[0]) throw notFound('Goal not found');
  return calculateGoalProgress(rows[0]);
}

export async function loadOwnedGoalMilestone(userId, goalId, milestoneId, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT id, user_id, goal_id, title, CAST(target_value AS CHAR) AS target_value,
            due_date, completed_at, sort_order, created_at, updated_at
     FROM goal_milestones
     WHERE id = ? AND goal_id = ? AND user_id = ? LIMIT 1`,
    [milestoneId, goalId, userId]
  );
  if (!rows[0]) throw notFound('Goal milestone not found');
  return { ...rows[0], completed: Boolean(rows[0].completed_at) };
}
