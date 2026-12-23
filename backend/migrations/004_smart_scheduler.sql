
-- 1. Add event columns separately
ALTER TABLE events
  ADD COLUMN color VARCHAR(9) NULL;

ALTER TABLE events
  ADD COLUMN recurrence_interval SMALLINT UNSIGNED NOT NULL DEFAULT 1;

ALTER TABLE events
  ADD COLUMN recurrence_days_of_week TINYINT UNSIGNED NULL;


-- 2. Add schedule columns separately
ALTER TABLE schedules
  ADD COLUMN recurrence_unit ENUM('none','daily','weekly','monthly')
  NOT NULL DEFAULT 'none';

ALTER TABLE schedules
  ADD COLUMN recurrence_interval SMALLINT UNSIGNED NOT NULL DEFAULT 1;

-- 3. Add schedule recurrence index
ALTER TABLE schedules
  ADD KEY idx_schedules_user_recurrence
  (user_id, recurrence_unit, active_from);

-- 4. Set existing schedule recurrence values
UPDATE schedules
SET recurrence_unit = CASE
  WHEN days_of_week IS NOT NULL AND date IS NULL THEN 'weekly'
  ELSE 'none'
END;


-- 5. Event occurrence overrides
CREATE TABLE event_occurrence_overrides (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  event_id BIGINT UNSIGNED NOT NULL,
  occurrence_date DATE NOT NULL,
  status ENUM('cancelled','overridden') NOT NULL,
  override_data JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_event_override_occurrence (event_id, occurrence_date),
  KEY idx_event_overrides_user_date (user_id, occurrence_date),
  CONSTRAINT fk_event_overrides_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_event_overrides_event FOREIGN KEY (event_id)
    REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- 6. Schedule occurrences
CREATE TABLE schedule_occurrences (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  schedule_id BIGINT UNSIGNED NOT NULL,
  occurrence_date DATE NOT NULL,
  status ENUM('completed','skipped') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_schedule_occurrence_date (schedule_id, occurrence_date),
  KEY idx_schedule_occurrences_user_date (user_id, occurrence_date),
  CONSTRAINT fk_schedule_occurrences_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_schedule_occurrences_schedule FOREIGN KEY (schedule_id)
    REFERENCES schedules(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- 7. Push subscriptions
CREATE TABLE push_subscriptions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_push_subscription_hash (token_hash),
  KEY idx_push_subscriptions_user (user_id),
  CONSTRAINT fk_push_subscriptions_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- 8. Reminder jobs
CREATE TABLE reminder_jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  source_type ENUM('event','schedule') NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  occurrence_key VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  due_at DATETIME NOT NULL,
  status ENUM('pending','processing','done','failed','cancelled') NOT NULL DEFAULT 'pending',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until DATETIME NULL,
  last_error VARCHAR(500) NULL,
  sent_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_reminder_occurrence (source_type, source_id, occurrence_key),
  KEY idx_reminder_jobs_due (status, due_at, id),
  KEY idx_reminder_jobs_user_due (user_id, due_at),
  CONSTRAINT fk_reminder_jobs_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- 9. Reminder deliveries
CREATE TABLE reminder_deliveries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reminder_job_id BIGINT UNSIGNED NOT NULL,
  push_subscription_id BIGINT UNSIGNED NOT NULL,
  status ENUM('pending','sent','failed') NOT NULL DEFAULT 'pending',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(500) NULL,
  sent_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_reminder_delivery_subscription
    (reminder_job_id, push_subscription_id),
  KEY idx_reminder_deliveries_status (reminder_job_id, status),
  CONSTRAINT fk_reminder_deliveries_job FOREIGN KEY (reminder_job_id)
    REFERENCES reminder_jobs(id) ON DELETE CASCADE,
  CONSTRAINT fk_reminder_deliveries_subscription FOREIGN KEY (push_subscription_id)
    REFERENCES push_subscriptions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
