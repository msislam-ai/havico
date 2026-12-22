import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { loadOwnedSubject, loadOwnedTopic } from '../services/study.js';
import { daysUntilExam, examProgress, validateExamMarks } from '../services/examPlanner.js';
import { localDateInZone, zonedDateTimeToEpoch } from '../services/scheduler.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';

const router = Router();
router.use(requireAuth);

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const PREPARATION = ['not_started', 'in_progress', 'ready'];
const EXAM_TYPES = ['written', 'oral', 'practical', 'quiz', 'midterm', 'final', 'other'];
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid calendar date');
const idSchema = z.coerce.number().int().positive();
const marksSchema = z.string().regex(/^(0|[1-9]\d{0,5})(?:\.\d{1,2})?$/).nullable();

const examSchema = z.object({
  subject_id: idSchema.nullable().optional(),
  title: z.string().trim().min(1).max(200),
  exam_type: z.enum(EXAM_TYPES).default('other'),
  exam_date: dateSchema,
  exam_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  location: z.string().trim().max(255).nullable().optional(),
  priority: z.enum(PRIORITIES).default('medium'),
  preparation: z.enum(PREPARATION).default('not_started'),
  syllabus: z.string().trim().max(20000).nullable().optional(),
  instructions: z.string().trim().max(20000).nullable().optional(),
  notes: z.string().trim().max(20000).nullable().optional(),
  remind_days_before: z.number().int().min(0).max(255).nullable().optional(),
  obtained_marks: marksSchema.optional(),
  total_marks: marksSchema.optional(),
  grade: z.string().trim().max(20).nullable().optional(),
  result_date: dateSchema.nullable().optional(),
  performance_notes: z.string().trim().max(20000).nullable().optional(),
}).strict();
const examUpdateSchema = examSchema.partial().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const syllabusSchema = z.object({
  study_topic_id: idSchema.nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  status: z.enum(['not_started', 'in_progress', 'done']).default('not_started'),
}).strict().refine((data) => data.study_topic_id || data.title, 'A title or Study topic is required');
const syllabusUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  status: z.enum(['not_started', 'in_progress', 'done']).optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'At least one field is required');
const revisionSchema = z.object({
  title: z.string().trim().min(1).max(200),
}).strict();
const revisionUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  completed: z.boolean().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const toId = (value) => idSchema.parse(value);
const toNumber = (value) => Number(value || 0);

const examSelect = `SELECT e.id, e.user_id, e.subject_id, e.title, e.exam_type,
       DATE_FORMAT(e.exam_date, '%Y-%m-%d') AS exam_date,
       TIME_FORMAT(e.exam_time, '%H:%i') AS exam_time,
       e.location, e.syllabus, e.instructions, e.preparation, e.priority, e.notes,
       e.remind_days_before,
       CAST(e.obtained_marks AS CHAR) AS obtained_marks,
       CAST(e.total_marks AS CHAR) AS total_marks,
       e.grade, DATE_FORMAT(e.result_date, '%Y-%m-%d') AS result_date, e.performance_notes,
       e.created_at, e.updated_at, s.name AS subject_name, s.color AS subject_color,
       (SELECT COUNT(*) FROM exam_syllabus_topics st WHERE st.exam_id = e.id AND st.user_id = e.user_id) AS syllabus_total,
       (SELECT COUNT(*) FROM exam_syllabus_topics st WHERE st.exam_id = e.id AND st.user_id = e.user_id AND st.status = 'done') AS syllabus_completed,
       (SELECT COUNT(*) FROM exam_revision_items ri WHERE ri.exam_id = e.id AND ri.user_id = e.user_id) AS revision_total,
       (SELECT COUNT(*) FROM exam_revision_items ri WHERE ri.exam_id = e.id AND ri.user_id = e.user_id AND ri.checked_at IS NOT NULL) AS revision_completed
       FROM exams e
       LEFT JOIN study_subjects s ON s.id = e.subject_id AND s.user_id = e.user_id`;

function publicExam(row, timeZone, today) {
  const { user_id: _userId, ...exam } = row;
  const syllabusTotal = toNumber(row.syllabus_total);
  const syllabusCompleted = toNumber(row.syllabus_completed);
  const revisionTotal = toNumber(row.revision_total);
  const revisionCompleted = toNumber(row.revision_completed);
  const total = syllabusTotal + revisionTotal;
  const completed = syllabusCompleted + revisionCompleted;
  return {
    ...exam,
    id: Number(row.id),
    subject_id: row.subject_id === null ? null : Number(row.subject_id),
    subject_color: row.subject_color || null,
    remind_days_before: row.remind_days_before === null ? null : Number(row.remind_days_before),
    obtained_marks: row.obtained_marks === null ? null : String(row.obtained_marks),
    total_marks: row.total_marks === null ? null : String(row.total_marks),
    days_remaining: daysUntilExam(row.exam_date, today || localDateInZone(new Date(), timeZone)),
    syllabus_total: syllabusTotal,
    syllabus_completed: syllabusCompleted,
    syllabus_percent: syllabusTotal ? Math.round((syllabusCompleted / syllabusTotal) * 100) : 0,
    revision_total: revisionTotal,
    revision_completed: revisionCompleted,
    progress_percent: total
      ? Math.round((completed / total) * 100)
      : row.preparation === 'ready' ? 100 : row.preparation === 'in_progress' ? 50 : 0,
  };
}

async function loadOwnedExam(executor, userId, examId, forUpdate = false) {
  const [rows] = await executor.execute(
    `SELECT * FROM exams WHERE id = ? AND user_id = ?${forUpdate ? ' FOR UPDATE' : ''}`,
    [examId, userId]
  );
  if (!rows[0]) throw notFound('Exam not found');
  return rows[0];
}

async function loadSyllabusItem(executor, userId, examId, itemId) {
  const [rows] = await executor.execute(
    'SELECT * FROM exam_syllabus_topics WHERE id = ? AND exam_id = ? AND user_id = ?',
    [itemId, examId, userId]
  );
  if (!rows[0]) throw notFound('Syllabus topic not found');
  return rows[0];
}

async function loadRevisionItem(executor, userId, examId, itemId) {
  const [rows] = await executor.execute(
    'SELECT * FROM exam_revision_items WHERE id = ? AND exam_id = ? AND user_id = ?',
    [itemId, examId, userId]
  );
  if (!rows[0]) throw notFound('Revision item not found');
  return rows[0];
}

function publicSyllabus(row) {
  const { user_id: _userId, ...item } = row;
  return {
    ...item,
    id: Number(row.id),
    study_topic_id: row.study_topic_id === null ? null : Number(row.study_topic_id),
  };
}

function publicRevision(row) {
  const { user_id: _userId, ...item } = row;
  return { ...item, id: Number(row.id), completed: row.checked_at !== null };
}

function handleDuplicate(error, message) {
  if (error.code === 'ER_DUP_ENTRY') throw conflict(message);
  throw error;
}

function validateLocalExamTime(examDate, examTime, timeZone) {
  if (!examTime) return;
  try {
    zonedDateTimeToEpoch(examDate, examTime, timeZone);
  } catch (error) {
    if (error instanceof RangeError) throw badRequest('The selected exam time does not exist in your timezone');
    throw error;
  }
}

router.get(
  '/widget',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const upcomingRows = await query(
      `${examSelect}
       WHERE e.user_id = ? AND e.exam_date >= ?
       ORDER BY e.exam_date, e.exam_time IS NULL, e.exam_time, e.id
       LIMIT 5`,
      [req.user.id, today]
    );
    const recentRows = await query(
      `${examSelect}
       WHERE e.user_id = ? AND e.exam_date < ?
       ORDER BY e.exam_date DESC, e.id DESC
       LIMIT 3`,
      [req.user.id, today]
    );
    res.json({
      today,
      upcoming: upcomingRows.map((row) => publicExam(row, req.user.timezone, today)),
      recently_completed: recentRows.map((row) => publicExam(row, req.user.timezone, today)),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const today = localDateInZone(new Date(), req.user.timezone);
    const rows = await query(
      `${examSelect}
       WHERE e.user_id = ?
       ORDER BY e.exam_date >= ? DESC, e.exam_date, e.exam_time IS NULL, e.exam_time, e.id`,
      [req.user.id, today]
    );
    res.json({ exams: rows.map((row) => publicExam(row, req.user.timezone, today)) });
  })
);

router.post(
  '/',
  validate(examSchema),
  asyncHandler(async (req, res) => {
    const data = req.body;
    if (!validateExamMarks(data.obtained_marks ?? null, data.total_marks ?? null)) {
      throw badRequest('Obtained marks and total marks must be supplied together, and obtained marks cannot exceed the total');
    }
    validateLocalExamTime(data.exam_date, data.exam_time, req.user.timezone);
    if (data.subject_id) await loadOwnedSubject(pool, req.user.id, data.subject_id, true);
    const [result] = await pool.execute(
      `INSERT INTO exams
       (user_id, subject_id, title, exam_type, exam_date, exam_time, location, syllabus, instructions,
        preparation, priority, notes, remind_days_before, obtained_marks, total_marks, grade, result_date, performance_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id, data.subject_id ?? null, data.title, data.exam_type, data.exam_date, data.exam_time ?? null,
        data.location ?? null, data.syllabus ?? null, data.instructions ?? null, data.preparation, data.priority,
        data.notes ?? null, data.remind_days_before ?? null, data.obtained_marks ?? null, data.total_marks ?? null,
        data.grade ?? null, data.result_date ?? null, data.performance_notes ?? null,
      ]
    );
    const [rows] = await pool.execute(`${examSelect} WHERE e.id = ? AND e.user_id = ?`, [result.insertId, req.user.id]);
    res.status(201).json({ exam: publicExam(rows[0], req.user.timezone) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    await loadOwnedExam(pool, req.user.id, examId);
    const [rows, syllabus, revisions] = await Promise.all([
      query(`${examSelect} WHERE e.id = ? AND e.user_id = ?`, [examId, req.user.id]),
      query(
        `SELECT st.*, t.title AS study_topic_title
         FROM exam_syllabus_topics st
         LEFT JOIN study_topics t ON t.id = st.study_topic_id AND t.user_id = st.user_id
         WHERE st.exam_id = ? AND st.user_id = ?
         ORDER BY st.sort_order, st.created_at, st.id`,
        [examId, req.user.id]
      ),
      query(
        'SELECT * FROM exam_revision_items WHERE exam_id = ? AND user_id = ? ORDER BY sort_order, created_at, id',
        [examId, req.user.id]
      ),
    ]);
    const exam = publicExam(rows[0], req.user.timezone);
    const progress = examProgress(syllabus, revisions, exam.preparation);
    res.json({
      exam: { ...exam, ...progress },
      syllabus_topics: syllabus.map(publicSyllabus),
      revision_items: revisions.map(publicRevision),
    });
  })
);

router.patch(
  '/:id',
  validate(examUpdateSchema),
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const changes = { ...req.body };
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const current = await loadOwnedExam(connection, req.user.id, examId, true);
      const subjectId = Object.hasOwn(changes, 'subject_id') ? changes.subject_id : current.subject_id;
      if (Object.hasOwn(changes, 'exam_date') || Object.hasOwn(changes, 'exam_time')) {
        validateLocalExamTime(
          changes.exam_date ?? current.exam_date,
          Object.hasOwn(changes, 'exam_time') ? changes.exam_time : current.exam_time,
          req.user.timezone
        );
      }
      if (Object.hasOwn(changes, 'subject_id') && subjectId !== null) {
        await loadOwnedSubject(connection, req.user.id, subjectId, Number(subjectId) !== Number(current.subject_id));
      }
      if (Object.hasOwn(changes, 'subject_id') && Number(subjectId) !== Number(current.subject_id)) {
        const [mismatchedPlans] = await connection.execute(
          `SELECT COUNT(*) AS count FROM study_sessions
           WHERE user_id = ? AND exam_id = ? AND (? IS NULL OR subject_id <> ?)`,
          [req.user.id, examId, subjectId, subjectId]
        );
        const [mismatchedTopics] = await connection.execute(
          `SELECT COUNT(*) AS count
           FROM exam_syllabus_topics st
           JOIN study_topics t ON t.id = st.study_topic_id AND t.user_id = st.user_id
          JOIN study_subjects s ON s.id = t.subject_id AND s.user_id = t.user_id
           WHERE st.user_id = ? AND st.exam_id = ? AND (? IS NULL OR t.subject_id <> ?)`,
          [req.user.id, examId, subjectId, subjectId]
        );
        if (Number(mismatchedPlans[0].count) || Number(mismatchedTopics[0].count)) {
          throw badRequest('Remove mismatched Study plans and syllabus links before changing this exam subject');
        }
      }
      if (changes.exam_date && changes.exam_date !== current.exam_date) {
        const [laterPlans] = await connection.execute(
          `SELECT COUNT(*) AS count FROM study_sessions
           WHERE user_id = ? AND exam_id = ? AND planned_date > ?`,
          [req.user.id, examId, changes.exam_date]
        );
        if (Number(laterPlans[0].count)) {
          throw badRequest('Move or remove linked Study plans after the new exam date before updating the exam');
        }
      }
      const obtained = Object.hasOwn(changes, 'obtained_marks') ? changes.obtained_marks : current.obtained_marks;
      const total = Object.hasOwn(changes, 'total_marks') ? changes.total_marks : current.total_marks;
      if (!validateExamMarks(obtained === null ? null : String(obtained), total === null ? null : String(total))) {
        throw badRequest('Obtained marks and total marks must be supplied together, and obtained marks cannot exceed the total');
      }
      const entries = Object.entries(changes);
      if (entries.length) {
        await connection.execute(
          `UPDATE exams SET ${entries.map(([key]) => `\`${key}\` = ?`).join(', ')} WHERE id = ? AND user_id = ?`,
          [...entries.map(([, value]) => value), examId, req.user.id]
        );
        if (['exam_date', 'exam_time', 'remind_days_before'].some((key) => Object.hasOwn(changes, key))) {
          await connection.execute(
            `DELETE FROM reminder_jobs
             WHERE user_id = ? AND source_type = 'exam' AND source_id = ?
               AND status IN ('pending','processing','cancelled')`,
            [req.user.id, examId]
          );
        }
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const [rows] = await pool.execute(`${examSelect} WHERE e.id = ? AND e.user_id = ?`, [examId, req.user.id]);
    res.json({ exam: publicExam(rows[0], req.user.timezone) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await loadOwnedExam(connection, req.user.id, examId, true);
      await connection.execute(
        'DELETE FROM reminder_jobs WHERE user_id = ? AND source_type = ? AND source_id = ?',
        [req.user.id, 'exam', examId]
      );
      await connection.execute(
        'DELETE FROM notifications WHERE user_id = ? AND ref_key LIKE ?',
        [req.user.id, `exam:${examId}:%`]
      );
      await connection.execute('DELETE FROM exams WHERE id = ? AND user_id = ?', [examId, req.user.id]);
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
  '/:id/syllabus',
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    await loadOwnedExam(pool, req.user.id, examId);
    const items = await query(
      `SELECT st.*, t.title AS study_topic_title
       FROM exam_syllabus_topics st
       LEFT JOIN study_topics t ON t.id = st.study_topic_id AND t.user_id = st.user_id
       WHERE st.exam_id = ? AND st.user_id = ?
       ORDER BY st.sort_order, st.created_at, st.id`,
      [examId, req.user.id]
    );
    res.json({ syllabus_topics: items.map(publicSyllabus) });
  })
);

router.post(
  '/:id/syllabus',
  validate(syllabusSchema),
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const exam = await loadOwnedExam(pool, req.user.id, examId);
    const studyTopicId = req.body.study_topic_id ?? null;
    let title = req.body.title;
    if (studyTopicId) {
      if (exam.subject_id === null) throw badRequest('Choose a subject for this exam before linking a Study topic');
      const topic = await loadOwnedTopic(pool, req.user.id, studyTopicId, Number(exam.subject_id));
      title ||= topic.title;
    }
    const [countRows] = await pool.execute(
      'SELECT COUNT(*) AS item_count FROM exam_syllabus_topics WHERE exam_id = ? AND user_id = ?',
      [examId, req.user.id]
    );
    try {
      const [result] = await pool.execute(
        `INSERT INTO exam_syllabus_topics (user_id, exam_id, study_topic_id, title, status, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [req.user.id, examId, studyTopicId, title, req.body.status, Number(countRows[0].item_count)]
      );
      const [rows] = await pool.execute('SELECT * FROM exam_syllabus_topics WHERE id = ? AND user_id = ?', [result.insertId, req.user.id]);
      res.status(201).json({ syllabus_topic: publicSyllabus(rows[0]) });
    } catch (error) {
      handleDuplicate(error, 'That Study topic is already in this exam syllabus');
    }
  })
);

router.patch(
  '/:id/syllabus/:itemId',
  validate(syllabusUpdateSchema),
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const itemId = toId(req.params.itemId);
    await loadOwnedExam(pool, req.user.id, examId);
    await loadSyllabusItem(pool, req.user.id, examId, itemId);
    const entries = Object.entries(req.body);
    await pool.execute(
      `UPDATE exam_syllabus_topics SET ${entries.map(([key]) => `\`${key}\` = ?`).join(', ')}
       WHERE id = ? AND exam_id = ? AND user_id = ?`,
      [...entries.map(([, value]) => value), itemId, examId, req.user.id]
    );
    const [rows] = await pool.execute('SELECT * FROM exam_syllabus_topics WHERE id = ? AND user_id = ?', [itemId, req.user.id]);
    res.json({ syllabus_topic: publicSyllabus(rows[0]) });
  })
);

router.delete(
  '/:id/syllabus/:itemId',
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const itemId = toId(req.params.itemId);
    await loadOwnedExam(pool, req.user.id, examId);
    await loadSyllabusItem(pool, req.user.id, examId, itemId);
    await pool.execute('DELETE FROM exam_syllabus_topics WHERE id = ? AND exam_id = ? AND user_id = ?', [itemId, examId, req.user.id]);
    res.status(204).end();
  })
);

router.get(
  '/:id/revisions',
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    await loadOwnedExam(pool, req.user.id, examId);
    const items = await query(
      'SELECT * FROM exam_revision_items WHERE exam_id = ? AND user_id = ? ORDER BY sort_order, created_at, id',
      [examId, req.user.id]
    );
    res.json({ revision_items: items.map(publicRevision) });
  })
);

router.post(
  '/:id/revisions',
  validate(revisionSchema),
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    await loadOwnedExam(pool, req.user.id, examId);
    const [countRows] = await pool.execute(
      'SELECT COUNT(*) AS item_count FROM exam_revision_items WHERE exam_id = ? AND user_id = ?',
      [examId, req.user.id]
    );
    const [result] = await pool.execute(
      `INSERT INTO exam_revision_items (user_id, exam_id, title, sort_order)
       VALUES (?, ?, ?, ?)`,
      [req.user.id, examId, req.body.title, Number(countRows[0].item_count)]
    );
    const [rows] = await pool.execute('SELECT * FROM exam_revision_items WHERE id = ? AND user_id = ?', [result.insertId, req.user.id]);
    res.status(201).json({ revision_item: publicRevision(rows[0]) });
  })
);

router.patch(
  '/:id/revisions/:itemId',
  validate(revisionUpdateSchema),
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const itemId = toId(req.params.itemId);
    await loadOwnedExam(pool, req.user.id, examId);
    await loadRevisionItem(pool, req.user.id, examId, itemId);
    const { completed, title } = req.body;
    const changes = [];
    const values = [];
    if (title !== undefined) {
      changes.push('title = ?');
      values.push(title);
    }
    if (completed !== undefined) {
      changes.push('checked_at = IF(?, UTC_TIMESTAMP(), NULL)');
      values.push(completed);
    }
    await pool.execute(
      `UPDATE exam_revision_items SET ${changes.join(', ')}
       WHERE id = ? AND exam_id = ? AND user_id = ?`,
      [...values, itemId, examId, req.user.id]
    );
    const [rows] = await pool.execute('SELECT * FROM exam_revision_items WHERE id = ? AND user_id = ?', [itemId, req.user.id]);
    res.json({ revision_item: publicRevision(rows[0]) });
  })
);

router.delete(
  '/:id/revisions/:itemId',
  asyncHandler(async (req, res) => {
    const examId = toId(req.params.id);
    const itemId = toId(req.params.itemId);
    await loadOwnedExam(pool, req.user.id, examId);
    await loadRevisionItem(pool, req.user.id, examId, itemId);
    await pool.execute('DELETE FROM exam_revision_items WHERE id = ? AND exam_id = ? AND user_id = ?', [itemId, examId, req.user.id]);
    res.status(204).end();
  })
);

export default router;
