-- 1. Update the user's primary category
ALTER TABLE users
  MODIFY COLUMN primary_category ENUM(
    'personal',
    'student',
    'freelancer',
    'developer',
    'business',
    'event_manager',
    'general',
    'project_manager'
  ) NOT NULL DEFAULT 'general';


-- 2. Add date and time preferences separately
ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS date_format
  ENUM('locale','dmy','mdy','ymd')
  NOT NULL DEFAULT 'locale';

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS time_format
  ENUM('12h','24h')
  NOT NULL DEFAULT '12h';


-- 3. Add daily review fields separately
ALTER TABLE daily_reviews
  ADD COLUMN IF NOT EXISTS energy TINYINT UNSIGNED NULL;

ALTER TABLE daily_reviews
  ADD COLUMN IF NOT EXISTS completed_tasks JSON NULL;

ALTER TABLE daily_reviews
  ADD COLUMN IF NOT EXISTS incomplete_tasks JSON NULL;

ALTER TABLE daily_reviews
  ADD COLUMN IF NOT EXISTS tomorrow_priorities JSON NULL;


-- 4. Create deleted Firebase UID tracking table
CREATE TABLE IF NOT EXISTS deleted_firebase_uids (
  firebase_uid_hash BINARY(32) NOT NULL,
  deleted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (firebase_uid_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;