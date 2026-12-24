-- Non-destructive additive migration: persistent daily progress history snapshots.
-- Stores immutable per-day historical summaries so editing/deleting tasks, habits,
-- or targets later never retroactively alters previous days' productivity history.

CREATE TABLE IF NOT EXISTS daily_progress_snapshots (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id                  BIGINT UNSIGNED NOT NULL,
  snapshot_date            DATE NOT NULL,
  tasks_planned            INT UNSIGNED NOT NULL DEFAULT 0,
  tasks_completed          INT UNSIGNED NOT NULL DEFAULT 0,
  tasks_overdue            INT UNSIGNED NOT NULL DEFAULT 0,
  habits_scheduled         INT UNSIGNED NOT NULL DEFAULT 0,
  habits_completed         INT UNSIGNED NOT NULL DEFAULT 0,
  habits_missed            INT UNSIGNED NOT NULL DEFAULT 0,
  focus_planned_seconds    INT UNSIGNED NOT NULL DEFAULT 0,
  focus_actual_seconds     INT UNSIGNED NOT NULL DEFAULT 0,
  focus_sessions_completed INT UNSIGNED NOT NULL DEFAULT 0,
  study_planned_minutes    INT UNSIGNED NOT NULL DEFAULT 0,
  study_actual_seconds     INT UNSIGNED NOT NULL DEFAULT 0,
  daily_progress_percent   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  productivity_score       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  goals_active_count       INT UNSIGNED NOT NULL DEFAULT 0,
  goals_avg_progress       DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  projects_active_count    INT UNSIGNED NOT NULL DEFAULT 0,
  projects_avg_progress    DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  created_at               TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at               TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_daily_snapshot_user_date (user_id, snapshot_date),
  KEY idx_daily_snapshot_user_date (user_id, snapshot_date),
  CONSTRAINT fk_daily_snapshots_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
