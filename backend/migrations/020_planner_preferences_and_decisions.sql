-- Non-destructive additive migration: Smart Daily Planner availability defaults and persisted decisions.
-- Reuses existing user_preferences (adding waking/working window + comfortable daily cap) and
-- adds planner_decisions so rejecting or postponing suggestions persists across reloads & regeneration.

ALTER TABLE user_preferences
  ADD COLUMN planner_start_time TIME NOT NULL DEFAULT '08:00:00',
  ADD COLUMN planner_end_time TIME NOT NULL DEFAULT '22:00:00',
  ADD COLUMN planner_max_daily_min SMALLINT UNSIGNED NOT NULL DEFAULT 360;

CREATE TABLE IF NOT EXISTS planner_decisions (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  plan_date  DATE NOT NULL,
  item_key   VARCHAR(80) NOT NULL,
  decision   ENUM('rejected','postponed') NOT NULL,
  reason     VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_planner_decision_user_date_item (user_id, plan_date, item_key),
  KEY idx_planner_decision_user_date (user_id, plan_date),
  CONSTRAINT fk_planner_decisions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
