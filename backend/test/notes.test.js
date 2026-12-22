import assert from 'node:assert/strict';
import test from 'node:test';
import notesRouter from '../src/routes/notes.js';
import { requireAuth } from '../src/middleware/auth.js';
import {
  assertOwnedNoteAssociation,
  assertOwnedNoteFolder,
  normalizeNoteTags,
  publicNote,
  sanitizeNoteContent,
} from '../src/services/notes.js';

test('Notes routes require Firebase authentication', () => {
  assert.equal(notesRouter.stack[0].handle, requireAuth);
});

test('note content sanitizer retains editor formatting and removes unsafe markup', () => {
  const content = sanitizeNoteContent(
    '<h2>Heading</h2><p><strong>Safe</strong> <a href="javascript:alert(1)">link</a></p>' +
    '<script>steal()</script><img src=x onerror=alert(1)>'
  );
  assert.match(content, /<h2>Heading<\/h2>/);
  assert.match(content, /<strong>Safe<\/strong>/);
  assert.doesNotMatch(content, /script|javascript:|onerror|<img/i);
});

test('note tags are trimmed, de-duplicated and preserve first-seen order', () => {
  assert.deepEqual(normalizeNoteTags([' work ', 'ideas', 'work', '', ' ideas ']), ['work', 'ideas']);
});

test('public notes normalize database JSON and do not expose the owner ID', () => {
  const note = publicNote({
    id: '7',
    user_id: 42,
    tags: '["work","ideas"]',
    pinned: 1,
    favorite: 0,
    archived: 0,
    content_version: 3,
  });
  assert.deepEqual(note.tags, ['work', 'ideas']);
  assert.equal(note.pinned, true);
  assert.equal(note.content_version, 3);
  assert.equal(Object.hasOwn(note, 'user_id'), false);
});

test('note folder and linked-record checks scope IDs to the authenticated user', async () => {
  const statements = [];
  const executor = {
    async execute(sql, params) {
      statements.push({ sql, params });
      return [params.at(-1) === 42 ? [{ id: params[0] }] : []];
    },
  };
  await assertOwnedNoteFolder(executor, 42, '9');
  await assertOwnedNoteAssociation(executor, 42, 'task_id', '17');
  assert.deepEqual(statements.map(({ params }) => params), [['9', 42], ['17', 42]]);
  await assert.rejects(assertOwnedNoteFolder(executor, 24, '9'), (error) => error.status === 404);
  await assert.rejects(assertOwnedNoteAssociation(executor, 24, 'goal_id', '17'), (error) => error.status === 404);
});
