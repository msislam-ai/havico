
-- =====================================================
-- HAVICO: MIGRATION 014 RECOVERY
-- Notification and reminder settings
-- TiDB - based on inspected database schema
-- =====================================================


-- 1. UPDATE NOTIFICATION TYPES

ALTER TABLE notifications
  MODIFY COLUMN type ENUM(
    'task',
    'event',
    'exam',
    'goal',
    'habit',
    'project',
    'focus',
    'general',
    'schedule',
    'budget',
    'system'
  ) NOT NULL DEFAULT 'system';


-- 2. NOTIFICATION INDEX
-- idx_notifications_user_created ALREADY EXISTS.
-- Do not create it again.


-- 3. USER PREFERENCE: NOTIFICATION CATEGORIES

ALTER TABLE user_preferences
  ADD COLUMN notification_categories JSON NULL;


-- 4. PUSH NOTIFICATIONS SETTING

ALTER TABLE user_preferences
  ADD COLUMN push_notifications_enabled
  TINYINT(1) NOT NULL DEFAULT 1;


-- 5. QUIET HOURS SETTINGS

ALTER TABLE user_preferences
  ADD COLUMN quiet_hours_enabled
  TINYINT(1) NOT NULL DEFAULT 0;


ALTER TABLE user_preferences
  ADD COLUMN quiet_hours_start TIME NULL;


ALTER TABLE user_preferences
  ADD COLUMN quiet_hours_end TIME NULL;


-- 6. UPDATE REMINDER SOURCE TYPE

ALTER TABLE reminder_jobs
  MODIFY COLUMN source_type
  ENUM('event', 'schedule', 'exam', 'reminder')
  NOT NULL;


-- 7. UPDATE OCCURRENCE KEY LENGTH

ALTER TABLE reminder_jobs
  MODIFY COLUMN occurrence_key
  VARCHAR(40)
  CHARACTER SET ascii
  COLLATE ascii_bin
  NOT NULL;


-- 8. CREATE USER REMINDERS TABLE

CREATE TABLE IF NOT EXISTS user_reminders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,

  category ENUM(
    'task',
    'event',
    'exam',
    'goal',
    'habit',
    'project',
    'focus',
    'general'
  ) NOT NULL DEFAULT 'general',

  related_type ENUM(
    'task',
    'event',
    'exam',
    'goal',
    'habit',
    'project',
    'focus'
  ) NULL,

  related_id BIGINT UNSIGNED NULL,

  title VARCHAR(200) NOT NULL,
  message VARCHAR(500) NULL,
  scheduled_at DATETIME NOT NULL,
  recurrence JSON NULL,

  status ENUM(
    'active',
    'paused',
    'cancelled',
    'completed'
  ) NOT NULL DEFAULT 'active',

  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),

  KEY idx_user_reminders_schedule
    (user_id, status, scheduled_at),

  CONSTRAINT fk_user_reminders_user
    FOREIGN KEY (user_id)
    REFERENCES users(id)
    ON DELETE CASCADE

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- =====================================================
-- END OF MIGRATION 014 RECOVERY
-- =====================================================
