CREATE TABLE IF NOT EXISTS focus_timer_state (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  mode           ENUM('focus','short_break','long_break') NOT NULL,
  title          VARCHAR(200) NULL,
  planned_seconds INT UNSIGNED NOT NULL,
  status         ENUM('running','paused') NOT NULL DEFAULT 'running',
  started_at     DATETIME NOT NULL,
  paused_at      DATETIME NULL,
  paused_seconds INT UNSIGNED NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_focus_timer_state_user (user_id),
  CONSTRAINT fk_focus_timer_state_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
