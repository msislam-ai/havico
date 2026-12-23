
-- =====================================================
-- HAVICO: EXAM PLANNER MIGRATION
-- TiDB-compatible version
-- =====================================================

-- 1. EXAMS TABLE
-- Add each column separately. Avoid AFTER dependencies.

ALTER TABLE exams
  ADD COLUMN exam_type ENUM(
    'written',
    'oral',
    'practical',
    'quiz',
    'midterm',
    'final',
    'other'
  ) NOT NULL DEFAULT 'other';

ALTER TABLE exams
  ADD COLUMN priority ENUM(
    'low',
    'medium',
    'high',
    'urgent'
  ) NOT NULL DEFAULT 'medium';

ALTER TABLE exams
  ADD COLUMN instructions TEXT NULL;

ALTER TABLE exams
  ADD COLUMN obtained_marks DECIMAL(8,2) NULL;

ALTER TABLE exams
  ADD COLUMN total_marks DECIMAL(8,2) NULL;

ALTER TABLE exams
  ADD COLUMN grade VARCHAR(20) NULL;

ALTER TABLE exams
  ADD COLUMN result_date DATE NULL;

ALTER TABLE exams
  ADD COLUMN performance_notes TEXT NULL;


-- 2. STUDY SESSIONS TABLE
-- Link study sessions with exams.

ALTER TABLE study_sessions
  ADD COLUMN exam_id BIGINT UNSIGNED NULL;

ALTER TABLE study_sessions
  ADD KEY idx_study_sessions_user_exam_date
  (user_id, exam_id, planned_date);

ALTER TABLE study_sessions
  ADD CONSTRAINT fk_study_sessions_exam
  FOREIGN KEY (exam_id)
  REFERENCES exams(id)
  ON DELETE SET NULL;


-- 3. REMINDER JOBS TABLE
-- Allow exam reminders.

ALTER TABLE reminder_jobs
  MODIFY COLUMN source_type
  ENUM('event', 'schedule', 'exam')
  NOT NULL;


-- 4. EXAM SYLLABUS TOPICS TABLE

CREATE TABLE IF NOT EXISTS exam_syllabus_topics (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  exam_id BIGINT UNSIGNED NOT NULL,
  study_topic_id BIGINT UNSIGNED NULL,
  title VARCHAR(200) NOT NULL,
  status ENUM(
    'not_started',
    'in_progress',
    'done'
  ) NOT NULL DEFAULT 'not_started',
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),

  UNIQUE KEY uq_exam_syllabus_study_topic
    (exam_id, study_topic_id),

  KEY idx_exam_syllabus_user_exam
    (user_id, exam_id, status),

  CONSTRAINT fk_exam_syllabus_user
    FOREIGN KEY (user_id)
    REFERENCES users(id)
    ON DELETE CASCADE,

  CONSTRAINT fk_exam_syllabus_exam
    FOREIGN KEY (exam_id)
    REFERENCES exams(id)
    ON DELETE CASCADE,

  CONSTRAINT fk_exam_syllabus_study_topic
    FOREIGN KEY (study_topic_id)
    REFERENCES study_topics(id)
    ON DELETE SET NULL

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- 5. EXAM REVISION ITEMS TABLE

CREATE TABLE IF NOT EXISTS exam_revision_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  exam_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  checked_at DATETIME NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),

  KEY idx_exam_revisions_user_exam
    (user_id, exam_id, sort_order),

  CONSTRAINT fk_exam_revisions_user
    FOREIGN KEY (user_id)
    REFERENCES users(id)
    ON DELETE CASCADE,

  CONSTRAINT fk_exam_revisions_exam
    FOREIGN KEY (exam_id)
    REFERENCES exams(id)
    ON DELETE CASCADE

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =====================================================
-- END OF MIGRATION 012
-- =====================================================
