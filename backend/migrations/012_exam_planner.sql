ALTER TABLE exams
  ADD COLUMN exam_type ENUM('written','oral','practical','quiz','midterm','final','other') NOT NULL DEFAULT 'other' AFTER title,
  ADD COLUMN priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium' AFTER preparation,
  ADD COLUMN instructions TEXT NULL AFTER syllabus,
  ADD COLUMN obtained_marks DECIMAL(8,2) NULL AFTER remind_days_before,
  ADD COLUMN total_marks DECIMAL(8,2) NULL AFTER obtained_marks,
  ADD COLUMN grade VARCHAR(20) NULL AFTER total_marks,
  ADD COLUMN result_date DATE NULL AFTER grade,
  ADD COLUMN performance_notes TEXT NULL AFTER result_date;

ALTER TABLE study_sessions
  ADD COLUMN exam_id BIGINT UNSIGNED NULL AFTER topic_id,
  ADD KEY idx_study_sessions_user_exam_date (user_id, exam_id, planned_date),
  ADD CONSTRAINT fk_study_sessions_exam FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE SET NULL;

ALTER TABLE reminder_jobs
  MODIFY COLUMN source_type ENUM('event','schedule','exam') NOT NULL;

CREATE TABLE exam_syllabus_topics (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL,
  exam_id         BIGINT UNSIGNED NOT NULL,
  study_topic_id  BIGINT UNSIGNED NULL,
  title           VARCHAR(200) NOT NULL,
  status          ENUM('not_started','in_progress','done') NOT NULL DEFAULT 'not_started',
  sort_order      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_exam_syllabus_study_topic (exam_id, study_topic_id),
  KEY idx_exam_syllabus_user_exam (user_id, exam_id, status),
  CONSTRAINT fk_exam_syllabus_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_exam_syllabus_exam FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
  CONSTRAINT fk_exam_syllabus_study_topic FOREIGN KEY (study_topic_id) REFERENCES study_topics(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE exam_revision_items (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  exam_id     BIGINT UNSIGNED NOT NULL,
  title       VARCHAR(200) NOT NULL,
  checked_at  DATETIME NULL,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_exam_revisions_user_exam (user_id, exam_id, sort_order),
  CONSTRAINT fk_exam_revisions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_exam_revisions_exam FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
