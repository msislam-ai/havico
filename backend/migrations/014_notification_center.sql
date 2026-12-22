ALTER TABLE notifications
  MODIFY COLUMN type ENUM(
    'task','event','exam','goal','habit','project','focus','general',
    'schedule','budget','system'
  ) NOT NULL DEFAULT 'system',
  ADD KEY idx_notifications_user_created (user_id, created_at, id);

ALTER TABLE user_preferences
  ADD COLUMN notification_categories JSON NULL AFTER sound_enabled,
  ADD COLUMN push_notifications_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER notification_categories,
  ADD COLUMN quiet_hours_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER push_notifications_enabled,
  ADD COLUMN quiet_hours_start TIME NULL AFTER quiet_hours_enabled,
  ADD COLUMN quiet_hours_end TIME NULL AFTER quiet_hours_start;

ALTER TABLE reminder_jobs
  MODIFY COLUMN source_type ENUM('event','schedule','exam','reminder') NOT NULL,
  MODIFY COLUMN occurrence_key VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL;

CREATE TABLE user_reminders (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL,
  category        ENUM('task','event','exam','goal','habit','project','focus','general') NOT NULL DEFAULT 'general',
  related_type    ENUM('task','event','exam','goal','habit','project','focus') NULL,
  related_id      BIGINT UNSIGNED NULL,
  title           VARCHAR(200) NOT NULL,
  message         VARCHAR(500) NULL,
  scheduled_at    DATETIME NOT NULL,
  recurrence      JSON NULL,
  status          ENUM('active','paused','cancelled','completed') NOT NULL DEFAULT 'active',
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_user_reminders_schedule (user_id, status, scheduled_at),
  CONSTRAINT fk_user_reminders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
