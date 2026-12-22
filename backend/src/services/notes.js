import sanitizeHtml from 'sanitize-html';
import { badRequest, notFound } from '../utils/errors.js';

const NOTE_ASSOCIATIONS = {
  project_id: 'projects',
  task_id: 'tasks',
  subject_id: 'study_subjects',
  goal_id: 'goals',
  event_id: 'events',
};

const NOTE_HTML_OPTIONS = {
  allowedTags: [
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
    'h1', 'h2', 'h3', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li',
    'a', 'hr', 'span', 'div', 'label', 'input',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    '*': ['class', 'data-type', 'data-checked'],
    input: ['type', 'checked', 'disabled', 'aria-hidden'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }, true),
    input: sanitizeHtml.simpleTransform('input', { disabled: 'disabled', 'aria-hidden': 'true' }, true),
  },
};

export function sanitizeNoteContent(content) {
  return sanitizeHtml(content || '', NOTE_HTML_OPTIONS);
}

export function normalizeNoteTags(tags = []) {
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
}

export function publicNote(note) {
  const { user_id: _userId, ...fields } = note;
  let tags = note.tags;
  if (typeof tags === 'string') tags = JSON.parse(tags);
  return {
    ...fields,
    tags: Array.isArray(tags) ? tags : [],
    pinned: Boolean(note.pinned),
    favorite: Boolean(note.favorite),
    archived: Boolean(note.archived),
    content_version: Number(note.content_version),
  };
}

export async function assertOwnedNoteAssociation(executor, userId, field, value) {
  const table = NOTE_ASSOCIATIONS[field];
  if (!table) throw badRequest('Unsupported note association');
  if (value == null) return;
  const [rows] = await executor.execute(
    `SELECT id FROM ${table} WHERE id = ? AND user_id = ? LIMIT 1`,
    [value, userId]
  );
  if (!rows[0]) throw notFound('Linked item not found');
}

export async function assertOwnedNoteFolder(executor, userId, folderId) {
  if (folderId == null) return;
  const [rows] = await executor.execute(
    'SELECT id FROM note_folders WHERE id = ? AND user_id = ? LIMIT 1',
    [folderId, userId]
  );
  if (!rows[0]) throw notFound('Folder not found');
}
