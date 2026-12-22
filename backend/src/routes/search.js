import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/errors.js';
import { localDateInZone } from '../services/habits.js';
import { sqlUtcToEpoch } from '../services/scheduler.js';

const router = Router();
router.use(requireAuth);

const querySchema = z.object({ q: z.string().trim().min(2).max(100) }).strict();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) throw parsed.error;
    const escaped = parsed.data.q.replace(/[\\%_]/g, '\\$&');
    const term = `%${escaped}%`;
    const userId = req.user.id;
    const [
      tasks,
      projects,
      goals,
      notes,
      habits,
      events,
      exams,
      subjects,
    ] = await Promise.all([
      query(
        `SELECT id, title, category, due_date FROM tasks
         WHERE user_id = ? AND (title LIKE ? OR description LIKE ? OR category LIKE ?)
         ORDER BY status = 'completed', due_date IS NULL, due_date, updated_at DESC LIMIT 5`,
        [userId, term, term, term]
      ),
      query(
        `SELECT id, name AS title, status, deadline FROM projects
         WHERE user_id = ? AND (name LIKE ? OR description LIKE ? OR category LIKE ?)
         ORDER BY status = 'archived', updated_at DESC LIMIT 5`,
        [userId, term, term, term]
      ),
      query(
        `SELECT id, title, category, deadline FROM goals
         WHERE user_id = ? AND (title LIKE ? OR description LIKE ? OR category LIKE ?)
         ORDER BY archived_at IS NOT NULL, updated_at DESC LIMIT 5`,
        [userId, term, term, term]
      ),
      query(
        `SELECT id, title, category, updated_at FROM notes
         WHERE user_id = ? AND (
           MATCH(title, content) AGAINST (? IN NATURAL LANGUAGE MODE)
           OR title LIKE ? OR content LIKE ?
         )
         ORDER BY archived ASC, pinned DESC, updated_at DESC LIMIT 5`,
        [userId, parsed.data.q, term, term]
      ),
      query(
        `SELECT id, name AS title, category, archived FROM habits
         WHERE user_id = ? AND (name LIKE ? OR category LIKE ?)
         ORDER BY archived ASC, updated_at DESC LIMIT 5`,
        [userId, term, term]
      ),
      query(
        `SELECT id, title, category, starts_at FROM events
         WHERE user_id = ? AND (title LIKE ? OR description LIKE ? OR location LIKE ? OR category LIKE ?)
         ORDER BY starts_at DESC LIMIT 5`,
        [userId, term, term, term, term]
      ),
      query(
        `SELECT e.id, e.title, e.exam_date, e.location, s.name AS subject_name
         FROM exams e
         LEFT JOIN study_subjects s ON s.id = e.subject_id AND s.user_id = e.user_id
         WHERE e.user_id = ? AND (
           e.title LIKE ? OR e.location LIKE ? OR e.syllabus LIKE ? OR e.notes LIKE ? OR s.name LIKE ?
         )
         ORDER BY e.exam_date DESC LIMIT 5`,
        [userId, term, term, term, term, term]
      ),
      query(
        `SELECT id, name AS title, description, archived FROM study_subjects
         WHERE user_id = ? AND archived = 0 AND (name LIKE ? OR description LIKE ?)
         ORDER BY archived ASC, updated_at DESC LIMIT 5`,
        [userId, term, term]
      ),
    ]);

    const groups = [
      {
        key: 'tasks',
        label: 'Tasks',
        items: tasks.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: [row.category, row.due_date ? `Due ${String(row.due_date).slice(0, 10)}` : null].filter(Boolean).join(' · '),
          href: `/tasks?task=${row.id}&q=${encodeURIComponent(row.title)}`,
        })),
      },
      {
        key: 'projects',
        label: 'Projects',
        items: projects.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: [row.status.replaceAll('_', ' '), row.deadline ? `Due ${String(row.deadline).slice(0, 10)}` : null].filter(Boolean).join(' · '),
          href: `/projects/${row.id}`,
        })),
      },
      {
        key: 'goals',
        label: 'Goals',
        items: goals.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: [row.category, row.deadline ? `Target ${String(row.deadline).slice(0, 10)}` : null].filter(Boolean).join(' · '),
          href: `/goals/${row.id}`,
        })),
      },
      {
        key: 'notes',
        label: 'Notes',
        items: notes.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: row.category || 'Personal note',
          href: `/notes?note=${row.id}`,
        })),
      },
      {
        key: 'habits',
        label: 'Habits',
        items: habits.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: [row.category, row.archived ? 'Archived' : null].filter(Boolean).join(' · '),
          href: `/habits?habit=${row.id}`,
        })),
      },
      {
        key: 'events',
        label: 'Events',
        items: events.map((row) => {
          const date = localDateInZone(new Date(sqlUtcToEpoch(row.starts_at)), req.user.timezone || 'UTC');
          return {
            id: String(row.id),
            title: row.title,
            detail: [row.category, date].filter(Boolean).join(' · '),
            href: `/calendar?date=${date}`,
          };
        }),
      },
      {
        key: 'exams',
        label: 'Exams',
        items: exams.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: [row.subject_name, String(row.exam_date).slice(0, 10)].filter(Boolean).join(' · '),
          href: `/exams/${row.id}`,
        })),
      },
      {
        key: 'subjects',
        label: 'Study subjects',
        items: subjects.map((row) => ({
          id: String(row.id),
          title: row.title,
          detail: row.archived ? 'Archived subject' : 'Study subject',
          href: `/study?subject=${row.id}`,
        })),
      },
    ].filter((group) => group.items.length > 0);

    res.json({ query: parsed.data.q, groups });
  })
);

export default router;
