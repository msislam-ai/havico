import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import {
  assertOwnedNoteAssociation,
  assertOwnedNoteFolder,
  normalizeNoteTags,
  publicNote,
  sanitizeNoteContent,
} from '../services/notes.js';

const router = Router();
router.use(requireAuth);

const idValue = z.union([
  z.string().regex(/^[1-9]\d{0,19}$/),
  z.number().int().positive().safe(),
]).transform(String);
const nullableId = z.union([z.literal(''), z.null(), idValue]).transform((value) => value || null);
const tagsValue = z.array(z.string().trim().min(1).max(40)).max(30).default([]);
const noteFields = {
  title: z.string().trim().min(1).max(255),
  content: z.string().max(1000000),
  category: z.string().trim().max(60).nullable().or(z.literal('')).transform((value) => value || null),
  tags: tagsValue,
  folder_id: nullableId,
  project_id: nullableId,
  task_id: nullableId,
  subject_id: nullableId,
  goal_id: nullableId,
  event_id: nullableId,
};
const createNoteSchema = z.object({
  ...noteFields,
  title: noteFields.title.default('Untitled'),
  content: noteFields.content.default(''),
  category: noteFields.category.optional(),
  tags: tagsValue,
  folder_id: nullableId.optional().default(null),
  project_id: nullableId.optional().default(null),
  task_id: nullableId.optional().default(null),
  subject_id: nullableId.optional().default(null),
  goal_id: nullableId.optional().default(null),
  event_id: nullableId.optional().default(null),
}).strict();
const updateNoteSchema = z.object({
  ...noteFields,
  content_version: z.number().int().positive(),
}).partial().strict()
  .refine((data) => Object.keys(data).some((key) => key !== 'content_version'), 'Provide at least one field to update')
  .refine((data) => data.content_version !== undefined, 'content_version is required');
const stateSchema = z.object({
  pinned: z.boolean().optional(),
  favorite: z.boolean().optional(),
  archived: z.boolean().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'Provide at least one state to update');
const folderSchema = z.object({
  name: z.string().trim().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).nullable().optional(),
  sort_order: z.number().int().min(0).max(65535).optional(),
}).strict();
const folderUpdateSchema = folderSchema.partial()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update');
const listQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  folder_id: z.union([z.literal('none'), idValue]).optional(),
  category: z.string().trim().max(60).optional(),
  tag: z.string().trim().min(1).max(40).optional(),
  pinned: z.enum(['true', 'false']).optional(),
  favorite: z.enum(['true', 'false']).optional(),
  sort: z.enum(['updated_desc', 'created_desc', 'title']).default('updated_desc'),
}).strict();
const noteId = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid note ID');
const folderId = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid folder ID');

async function loadOwnedNote(userId, id, executor = pool) {
  const [rows] = await executor.execute(
    'SELECT * FROM notes WHERE id = ? AND user_id = ? LIMIT 1',
    [id, userId]
  );
  if (!rows[0]) throw notFound('Note not found');
  return publicNote(rows[0]);
}

async function validateAssociations(executor, userId, data) {
  await assertOwnedNoteFolder(executor, userId, data.folder_id);
  for (const field of ['project_id', 'task_id', 'subject_id', 'goal_id', 'event_id']) {
    await assertOwnedNoteAssociation(executor, userId, field, data[field]);
  }
}

function isDuplicateKey(error) {
  return error?.code === 'ER_DUP_ENTRY';
}

function publicFolder(folder) {
  const { user_id: _userId, ...fields } = folder;
  return {
    ...fields,
    ...(folder.note_count === undefined ? {} : { note_count: Number(folder.note_count) }),
  };
}

router.get('/folders', asyncHandler(async (req, res) => {
  const folders = await query(
    `SELECT f.*, COUNT(n.id) AS note_count
     FROM note_folders f
     LEFT JOIN notes n ON n.folder_id = f.id AND n.user_id = f.user_id AND n.archived = 0
     WHERE f.user_id = ?
     GROUP BY f.id
     ORDER BY f.sort_order ASC, f.name ASC`,
    [req.user.id]
  );
  res.json({ folders: folders.map(publicFolder) });
}));

router.post('/folders', asyncHandler(async (req, res) => {
  const parsed = folderSchema.safeParse(req.body);
  if (!parsed.success) throw parsed.error;
  const { name, color = null, sort_order: sortOrder = 0 } = parsed.data;
  try {
    const [result] = await pool.execute(
      'INSERT INTO note_folders (user_id, name, color, sort_order) VALUES (?, ?, ?, ?)',
      [req.user.id, name, color, sortOrder]
    );
    const [folders] = await pool.execute('SELECT * FROM note_folders WHERE id = ? AND user_id = ?', [result.insertId, req.user.id]);
    res.status(201).json({ folder: publicFolder(folders[0]) });
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('A folder with that name already exists');
    throw error;
  }
}));

router.patch('/folders/:id', asyncHandler(async (req, res) => {
  const id = folderId.parse(req.params.id);
  const parsed = folderUpdateSchema.safeParse(req.body);
  if (!parsed.success) throw parsed.error;
  const current = await pool.execute('SELECT id FROM note_folders WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!current[0][0]) throw notFound('Folder not found');
  const columns = { name: 'name', color: 'color', sort_order: 'sort_order' };
  const entries = Object.entries(parsed.data);
  try {
    await pool.execute(
      `UPDATE note_folders SET ${entries.map(([key]) => `\`${columns[key]}\` = ?`).join(', ')} WHERE id = ? AND user_id = ?`,
      [...entries.map(([, value]) => value), id, req.user.id]
    );
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('A folder with that name already exists');
    throw error;
  }
  const [folders] = await pool.execute('SELECT * FROM note_folders WHERE id = ? AND user_id = ?', [id, req.user.id]);
  res.json({ folder: publicFolder(folders[0]) });
}));

router.delete('/folders/:id', asyncHandler(async (req, res) => {
  const id = folderId.parse(req.params.id);
  const [result] = await pool.execute('DELETE FROM note_folders WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!result.affectedRows) throw notFound('Folder not found');
  res.status(204).end();
}));

router.get('/tags', asyncHandler(async (req, res) => {
  const rows = await query('SELECT tags FROM notes WHERE user_id = ? AND archived = 0 AND tags IS NOT NULL', [req.user.id]);
  const tags = [...new Set(rows.flatMap((row) => Array.isArray(row.tags) ? row.tags : []))].sort((a, b) => a.localeCompare(b));
  res.json({ tags });
}));

router.get('/filters', asyncHandler(async (req, res) => {
  const [categories, rows] = await Promise.all([
    query('SELECT DISTINCT category FROM notes WHERE user_id = ? AND category IS NOT NULL AND archived = 0 ORDER BY category', [req.user.id]),
    query('SELECT tags FROM notes WHERE user_id = ? AND archived = 0 AND tags IS NOT NULL', [req.user.id]),
  ]);
  const tags = [...new Set(rows.flatMap((row) => Array.isArray(row.tags) ? row.tags : []))].sort((a, b) => a.localeCompare(b));
  res.json({ categories: categories.map((row) => row.category), tags });
}));

router.get('/', asyncHandler(async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) throw parsed.error;
  const { q, archived, folder_id: folderIdFilter, category, tag, pinned, favorite, sort } = parsed.data;
  const clauses = ['n.user_id = ?'];
  const params = [req.user.id];
  if (archived !== 'all') {
    clauses.push('n.archived = ?');
    params.push(archived === 'true' ? 1 : 0);
  }
  if (folderIdFilter === 'none') clauses.push('n.folder_id IS NULL');
  else if (folderIdFilter) {
    clauses.push('n.folder_id = ?');
    params.push(folderIdFilter);
  }
  if (category) {
    clauses.push('n.category = ?');
    params.push(category);
  }
  if (tag) {
    clauses.push('JSON_CONTAINS(n.tags, JSON_QUOTE(?))');
    params.push(tag);
  }
  if (pinned !== undefined) {
    clauses.push('n.pinned = ?');
    params.push(pinned === 'true' ? 1 : 0);
  }
  if (favorite !== undefined) {
    clauses.push('n.favorite = ?');
    params.push(favorite === 'true' ? 1 : 0);
  }
  if (q) {
    clauses.push('(n.title LIKE ? OR n.content LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const ordering = {
    updated_desc: 'n.pinned DESC, n.updated_at DESC',
    created_desc: 'n.pinned DESC, n.created_at DESC',
    title: 'n.pinned DESC, n.title ASC',
  }[sort];
  const notes = await query(
    `SELECT n.*, f.name AS folder_name, f.color AS folder_color
     FROM notes n LEFT JOIN note_folders f ON f.id = n.folder_id AND f.user_id = n.user_id
     WHERE ${clauses.join(' AND ')} ORDER BY ${ordering}`,
    params
  );
  res.json({ notes: notes.map(publicNote) });
}));

router.post('/', asyncHandler(async (req, res) => {
  const parsed = createNoteSchema.safeParse(req.body);
  if (!parsed.success) throw parsed.error;
  const data = parsed.data;
  await validateAssociations(pool, req.user.id, data);
  const [result] = await pool.execute(
    `INSERT INTO notes
       (user_id, title, content, category, tags, folder_id, project_id, task_id, subject_id, goal_id, event_id)
     VALUES (?, ?, ?, ?, CAST(? AS JSON), ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id, data.title, sanitizeNoteContent(data.content), data.category || null,
      JSON.stringify(normalizeNoteTags(data.tags)), data.folder_id, data.project_id,
      data.task_id, data.subject_id, data.goal_id, data.event_id,
    ]
  );
  res.status(201).json({ note: await loadOwnedNote(req.user.id, String(result.insertId)) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const id = noteId.parse(req.params.id);
  res.json({ note: await loadOwnedNote(req.user.id, id) });
}));

router.patch('/:id/state', asyncHandler(async (req, res) => {
  const id = noteId.parse(req.params.id);
  const parsed = stateSchema.safeParse(req.body);
  if (!parsed.success) throw parsed.error;
  await loadOwnedNote(req.user.id, id);
  const columns = { pinned: 'pinned', favorite: 'favorite', archived: 'archived' };
  const entries = Object.entries(parsed.data);
  const assignments = entries.map(([key]) => `\`${columns[key]}\` = ?`);
  const values = entries.map(([, value]) => value ? 1 : 0);
  await pool.execute(
    `UPDATE notes SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
    [...values, id, req.user.id]
  );
  res.json({ note: await loadOwnedNote(req.user.id, id) });
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const id = noteId.parse(req.params.id);
  const parsed = updateNoteSchema.safeParse(req.body);
  if (!parsed.success) throw parsed.error;
  const data = parsed.data;
  await loadOwnedNote(req.user.id, id);
  await validateAssociations(pool, req.user.id, Object.fromEntries(
    ['folder_id', 'project_id', 'task_id', 'subject_id', 'goal_id', 'event_id']
      .filter((field) => data[field] !== undefined)
      .map((field) => [field, data[field]])
  ));
  const columns = {
    title: 'title',
    content: 'content',
    category: 'category',
    tags: 'tags',
    folder_id: 'folder_id',
    project_id: 'project_id',
    task_id: 'task_id',
    subject_id: 'subject_id',
    goal_id: 'goal_id',
    event_id: 'event_id',
  };
  const entries = Object.entries(data).filter(([key]) => columns[key]);
  const assignments = entries.map(([key]) => key === 'tags' ? '`tags` = CAST(? AS JSON)' : `\`${columns[key]}\` = ?`);
  const values = entries.map(([key, value]) => {
    if (key === 'content') return sanitizeNoteContent(value);
    if (key === 'tags') return JSON.stringify(normalizeNoteTags(value));
    return value;
  });
  const [result] = await pool.execute(
    `UPDATE notes
     SET ${assignments.join(', ')}, content_version = content_version + 1
     WHERE id = ? AND user_id = ? AND content_version = ?`,
    [...values, id, req.user.id, data.content_version]
  );
  if (!result.affectedRows) {
    const latest = await loadOwnedNote(req.user.id, id);
    throw conflict('This note changed elsewhere. Review the latest version before saving.', {
      conflicts: { note: latest },
    });
  }
  res.json({ note: await loadOwnedNote(req.user.id, id) });
}));

router.post('/:id/duplicate', asyncHandler(async (req, res) => {
  const id = noteId.parse(req.params.id);
  if (Object.keys(req.body || {}).length) throw badRequest('This operation does not accept a request body');
  const source = await loadOwnedNote(req.user.id, id);
  const copyTitle = `${[...source.title].slice(0, 248).join('')} (copy)`;
  const [result] = await pool.execute(
    `INSERT INTO notes
       (user_id, title, content, category, tags, folder_id, project_id, task_id, subject_id, goal_id, event_id)
     VALUES (?, ?, ?, ?, CAST(? AS JSON), ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id, copyTitle, source.content || '', source.category, JSON.stringify(source.tags),
      source.folder_id, source.project_id, source.task_id, source.subject_id, source.goal_id, source.event_id,
    ]
  );
  res.status(201).json({ note: await loadOwnedNote(req.user.id, String(result.insertId)) });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const id = noteId.parse(req.params.id);
  const [result] = await pool.execute('DELETE FROM notes WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!result.affectedRows) throw notFound('Note not found');
  res.status(204).end();
}));

export default router;
