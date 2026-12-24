-- Non-destructive additive migration: Achievement, XP, Level, and Recovery Reward system.
-- Intentionally omits foreign keys to deletable activity tables (tasks, habits, goals, projects,
-- focus_sessions, recovery_challenges) so earned XP, levels, and unlocked achievements remain
-- permanently intact even if original records are edited, reset, or deleted.

CREATE TABLE IF NOT EXISTS user_reward_profiles (
  user_id                      BIGINT UNSIGNED NOT NULL,
  total_xp                     INT UNSIGNED NOT NULL DEFAULT 0,
  current_level                SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  xp_from_tasks                INT UNSIGNED NOT NULL DEFAULT 0,
  xp_from_habits               INT UNSIGNED NOT NULL DEFAULT 0,
  xp_from_goals                INT UNSIGNED NOT NULL DEFAULT 0,
  xp_from_projects             INT UNSIGNED NOT NULL DEFAULT 0,
  xp_from_focus                INT UNSIGNED NOT NULL DEFAULT 0,
  xp_from_recovery             INT UNSIGNED NOT NULL DEFAULT 0,
  xp_from_achievements         INT UNSIGNED NOT NULL DEFAULT 0,
  comebacks_count              INT UNSIGNED NOT NULL DEFAULT 0,
  rebuilt_streaks_count        INT UNSIGNED NOT NULL DEFAULT 0,
  daily_plans_completed_count  INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at                   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_reward_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS xp_events (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL,
  reward_key      VARCHAR(160) NOT NULL,
  source_type     VARCHAR(40) NOT NULL,
  source_id       VARCHAR(64) NULL,
  title_snapshot  VARCHAR(255) NULL,
  xp_amount       INT UNSIGNED NOT NULL,
  category        VARCHAR(30) NOT NULL DEFAULT 'general',
  reason          VARCHAR(255) NOT NULL,
  award_date      DATE NOT NULL,
  metadata        JSON NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_xp_user_key (user_id, reward_key),
  KEY idx_xp_user_date (user_id, award_date),
  KEY idx_xp_user_created (user_id, created_at, id),
  CONSTRAINT fk_xp_events_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_achievements (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id           BIGINT UNSIGNED NOT NULL,
  achievement_key   VARCHAR(80) NOT NULL,
  category          VARCHAR(30) NOT NULL,
  title             VARCHAR(160) NOT NULL,
  description       VARCHAR(255) NOT NULL,
  xp_reward         INT UNSIGNED NOT NULL DEFAULT 0,
  tier              ENUM('bronze','silver','gold','platinum') NOT NULL DEFAULT 'bronze',
  progress_snapshot JSON NULL,
  unlocked_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ach_user_key (user_id, achievement_key),
  KEY idx_ach_user_unlocked (user_id, unlocked_at),
  CONSTRAINT fk_user_achievements_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS reward_fingerprints (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  fp_key      VARCHAR(128) NOT NULL,
  fp_date     DATE NOT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_fp_user_key (user_id, fp_key),
  KEY idx_fp_user_date (user_id, fp_date),
  CONSTRAINT fk_reward_fp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
