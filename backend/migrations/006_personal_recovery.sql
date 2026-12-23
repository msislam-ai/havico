
-- =====================================================
-- 1. Update recovery_challenges
-- =====================================================

ALTER TABLE recovery_challenges
  ADD COLUMN description TEXT NULL;

ALTER TABLE recovery_challenges
  ADD COLUMN category VARCHAR(60) NULL;

ALTER TABLE recovery_challenges
  ADD COLUMN motivation TEXT NULL;

ALTER TABLE recovery_challenges
  MODIFY COLUMN status
  ENUM('active','paused','completed','archived')
  NOT NULL DEFAULT 'active';


-- =====================================================
-- 2. Create recovery_attempts
-- =====================================================

CREATE TABLE recovery_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  challenge_id BIGINT UNSIGNED NOT NULL,
  attempt_number SMALLINT UNSIGNED NOT NULL,
  start_date DATE NOT NULL,
  target_days SMALLINT UNSIGNED NOT NULL,
  status ENUM('active','paused','completed','reset','archived')
    NOT NULL DEFAULT 'active',
  completed_at DATETIME NULL,
  ended_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uq_recovery_attempt_number (challenge_id, attempt_number),
  KEY idx_recovery_attempt_user_status (user_id, status),
  KEY idx_recovery_attempt_challenge_date (challenge_id, start_date),

  CONSTRAINT fk_recovery_attempt_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,

  CONSTRAINT fk_recovery_attempt_challenge
    FOREIGN KEY (challenge_id) REFERENCES recovery_challenges(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- =====================================================
-- 3. Migrate existing challenges into attempts
-- =====================================================

INSERT INTO recovery_attempts
  (user_id, challenge_id, attempt_number, start_date,
   target_days, status, completed_at, ended_at)

SELECT
  user_id,
  id,
  GREATEST(attempt, 1),
  start_date,
  target_days,

  CASE status
    WHEN 'completed' THEN 'completed'
    WHEN 'archived' THEN 'archived'
    ELSE 'active'
  END,

  completed_at,

  CASE
    WHEN status IN ('completed','archived')
    THEN COALESCE(completed_at, updated_at)
    ELSE NULL
  END

FROM recovery_challenges;


-- =====================================================
-- 4. Add attempt_id to recovery_logs
-- =====================================================

ALTER TABLE recovery_logs
  ADD COLUMN attempt_id BIGINT UNSIGNED NULL;

ALTER TABLE recovery_logs
  ADD KEY idx_recovery_logs_attempt_date (attempt_id, log_date);

ALTER TABLE recovery_logs
  ADD CONSTRAINT fk_recovery_logs_attempt
  FOREIGN KEY (attempt_id) REFERENCES recovery_attempts(id)
  ON DELETE CASCADE;


-- =====================================================
-- 5. Link existing recovery logs to attempts
-- =====================================================

UPDATE recovery_logs l

INNER JOIN recovery_challenges c
  ON c.id = l.challenge_id

INNER JOIN recovery_attempts a
  ON a.challenge_id = c.id
  AND a.attempt_number = GREATEST(c.attempt, 1)

SET l.attempt_id = a.id

WHERE l.attempt_id IS NULL;


-- =====================================================
-- 6. Create recovery_attempt_pauses
-- =====================================================

CREATE TABLE recovery_attempt_pauses (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  attempt_id BIGINT UNSIGNED NOT NULL,
  paused_on DATE NOT NULL,
  resumed_on DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_recovery_pause_attempt_date (attempt_id, paused_on),
  KEY idx_recovery_pause_user (user_id),

  CONSTRAINT fk_recovery_pause_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,

  CONSTRAINT fk_recovery_pause_attempt
    FOREIGN KEY (attempt_id) REFERENCES recovery_attempts(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- =====================================================
-- 7. Create recovery_milestones
-- =====================================================

CREATE TABLE recovery_milestones (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  challenge_id BIGINT UNSIGNED NOT NULL,
  day_number SMALLINT UNSIGNED NOT NULL,
  label VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uq_recovery_milestone_day (challenge_id, day_number),
  KEY idx_recovery_milestone_user (user_id, challenge_id),

  CONSTRAINT fk_recovery_milestone_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,

  CONSTRAINT fk_recovery_milestone_challenge
    FOREIGN KEY (challenge_id) REFERENCES recovery_challenges(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- =====================================================
-- 8. Insert default recovery milestones
-- =====================================================

INSERT INTO recovery_milestones
  (user_id, challenge_id, day_number, label)

SELECT
  c.user_id,
  c.id,
  m.day_number,
  m.label

FROM recovery_challenges c

CROSS JOIN (
  SELECT 1 AS day_number, 'Day 1' AS label
  UNION ALL SELECT 3, 'Day 3'
  UNION ALL SELECT 7, 'Day 7'
  UNION ALL SELECT 14, 'Day 14'
  UNION ALL SELECT 30, 'Day 30'
  UNION ALL SELECT 60, 'Day 60'
  UNION ALL SELECT 90, 'Day 90'
) m;


-- =====================================================
-- 9. Create recovery_notes
-- =====================================================

CREATE TABLE recovery_notes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  challenge_id BIGINT UNSIGNED NOT NULL,
  attempt_id BIGINT UNSIGNED NOT NULL,
  note_date DATE NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_recovery_notes_attempt_date (attempt_id, note_date),
  KEY idx_recovery_notes_user_challenge (user_id, challenge_id),

  CONSTRAINT fk_recovery_note_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,

  CONSTRAINT fk_recovery_note_challenge
    FOREIGN KEY (challenge_id) REFERENCES recovery_challenges(id)
    ON DELETE CASCADE,

  CONSTRAINT fk_recovery_note_attempt
    FOREIGN KEY (attempt_id) REFERENCES recovery_attempts(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
