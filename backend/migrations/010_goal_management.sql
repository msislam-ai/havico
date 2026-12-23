ALTER TABLE goals
  ADD COLUMN goal_type ENUM('short_term','long_term')
    NOT NULL DEFAULT 'short_term';

ALTER TABLE goals
  ADD COLUMN priority ENUM('low','medium','high','urgent')
    NOT NULL DEFAULT 'medium';

ALTER TABLE goals
  ADD COLUMN progress_method ENUM('manual','milestones')
    NOT NULL DEFAULT 'manual';

ALTER TABLE goals
  ADD COLUMN archived_at DATETIME NULL;

ALTER TABLE goals
  ADD KEY idx_goals_user_archive_due
    (user_id, archived_at, status, deadline);

ALTER TABLE goal_milestones
  ADD COLUMN updated_at TIMESTAMP NOT NULL
    DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP;

ALTER TABLE goal_milestones
  ADD KEY idx_goal_milestones_user_goal_due
    (user_id, goal_id, due_date);