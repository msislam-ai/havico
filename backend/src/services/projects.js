import { conflict, notFound } from '../utils/errors.js';

export async function assertOwnedProject(executor, userId, projectId, { allowArchived = true } = {}) {
  if (projectId == null) return null;
  const [rows] = await executor.execute(
    'SELECT id, status FROM projects WHERE id = ? AND user_id = ? LIMIT 1',
    [projectId, userId]
  );
  const project = rows[0];
  if (!project) throw notFound('Project not found');
  if (!allowArchived && project.status === 'archived') {
    throw conflict('Restore this project before adding tasks to it');
  }
  return project;
}

export async function recordProjectActivity(executor, userId, projectId, action, summary) {
  if (projectId == null) return;
  await executor.execute(
    'INSERT INTO project_activity (user_id, project_id, action, summary) VALUES (?, ?, ?, ?)',
    [userId, projectId, action, summary.slice(0, 300)]
  );
  await executor.execute(
    'UPDATE projects SET updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
    [projectId, userId]
  );
}
