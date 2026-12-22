import { localDateRangeUtc, sqlUtcToEpoch, utcDateTime, zonedDateTimeToEpoch } from './scheduler.js';
import { badRequest, notFound } from '../utils/errors.js';

export function examProgress(syllabusTopics, revisionItems, preparation) {
  const syllabusTotal = syllabusTopics.length;
  const syllabusDone = syllabusTopics.filter((topic) => topic.status === 'done').length;
  const revisionTotal = revisionItems.length;
  const revisionDone = revisionItems.filter((item) => item.checked_at !== null).length;
  const total = syllabusTotal + revisionTotal;
  const completed = syllabusDone + revisionDone;

  return {
    syllabus_total: syllabusTotal,
    syllabus_completed: syllabusDone,
    syllabus_percent: syllabusTotal ? Math.round((syllabusDone / syllabusTotal) * 100) : 0,
    revision_total: revisionTotal,
    revision_completed: revisionDone,
    total,
    completed,
    progress_percent: total
      ? Math.round((completed / total) * 100)
      : preparation === 'ready' ? 100 : preparation === 'in_progress' ? 50 : 0,
  };
}

export function daysUntilExam(examDate, localToday) {
  const exam = Date.parse(`${examDate}T00:00:00.000Z`);
  const today = Date.parse(`${localToday}T00:00:00.000Z`);
  if (
    !Number.isFinite(exam)
    || !Number.isFinite(today)
    || new Date(exam).toISOString().slice(0, 10) !== examDate
    || new Date(today).toISOString().slice(0, 10) !== localToday
  ) {
    throw new RangeError('Invalid exam date');
  }
  return Math.trunc((exam - today) / 86_400_000);
}

function marksInHundredths(value) {
  const match = /^(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  return BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
}

export function validateExamMarks(obtainedMarks, totalMarks) {
  if ((obtainedMarks === null) !== (totalMarks === null)) return false;
  if (obtainedMarks === null) return true;
  const obtained = marksInHundredths(obtainedMarks);
  const total = marksInHundredths(totalMarks);
  return obtained !== null && total !== null && total > 0n && obtained <= total;
}

export function examReminderDueAt(exam, timeZone) {
  const examStart = exam.exam_time
    ? zonedDateTimeToEpoch(exam.exam_date, exam.exam_time, timeZone)
    : sqlUtcToEpoch(localDateRangeUtc(exam.exam_date, exam.exam_date, timeZone).start);
  return utcDateTime(examStart - Number(exam.remind_days_before) * 86_400_000);
}

export async function assertExamStudyPlan(executor, userId, subjectId, examId, plannedDate = null) {
  if (examId === undefined || examId === null) return;
  const [rows] = await executor.execute(
    'SELECT id, subject_id, exam_date FROM exams WHERE id = ? AND user_id = ?',
    [examId, userId]
  );
  if (!rows[0]) throw notFound('Exam not found');
  if (rows[0].subject_id === null || Number(rows[0].subject_id) !== Number(subjectId)) {
    throw badRequest('The planned study block must use the exam subject');
  }
  if (plannedDate && plannedDate > rows[0].exam_date) {
    throw badRequest('An exam-linked study block must be scheduled on or before the exam date');
  }
}
