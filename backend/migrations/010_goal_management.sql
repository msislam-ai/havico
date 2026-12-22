ALTER TABLE goals
  ADD COLUMN goal_type ENUM('short_term','long_term') NOT NULL DEFAULT 'short_term' AFTER category,
  ADD COLUMN priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium' AFTER goal_type,
  ADD COLUMN progress_method ENUM('manual','milestones') NOT NULL DEFAULT 'manual' AFTER priority,
  ADD COLUMN archived_at DATETIME NULL AFTER completed_at,
  ADD KEY idx_goals_user_archive_due (user_id, archived_at, status, deadline);

ALTER TABLE goal_milestones
  ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at,
  ADD KEY idx_goal_milestones_user_goal_due (user_id, goal_id, due_date);
