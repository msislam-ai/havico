ALTER TABLE users
  MODIFY COLUMN primary_category ENUM(
    'personal','student','freelancer','developer','business','event_manager','general','project_manager'
  ) NOT NULL DEFAULT 'general';

ALTER TABLE user_preferences
  ADD COLUMN date_format ENUM('locale','dmy','mdy','ymd') NOT NULL DEFAULT 'locale' AFTER currency,
  ADD COLUMN time_format ENUM('12h','24h') NOT NULL DEFAULT '12h' AFTER date_format;

ALTER TABLE daily_reviews
  ADD COLUMN energy TINYINT UNSIGNED NULL AFTER mood,
  ADD COLUMN completed_tasks JSON NULL AFTER reflection,
  ADD COLUMN incomplete_tasks JSON NULL AFTER completed_tasks,
  ADD COLUMN tomorrow_priorities JSON NULL AFTER incomplete_tasks;

CREATE TABLE deleted_firebase_uids (
  firebase_uid_hash BINARY(32) NOT NULL,
  deleted_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (firebase_uid_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
