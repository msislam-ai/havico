ALTER TABLE projects
  ADD COLUMN start_date DATE NULL AFTER description,
  ADD COLUMN status_before_archive ENUM('planning','active','on_hold','completed') NULL AFTER status,
  ADD COLUMN category VARCHAR(60) NULL AFTER priority,
  ADD KEY idx_projects_user_deadline (user_id, status, deadline);

CREATE TABLE project_milestones (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  project_id   BIGINT UNSIGNED NOT NULL,
  title        VARCHAR(200) NOT NULL,
  due_date     DATE NULL,
  completed_at DATETIME NULL,
  sort_order   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_project_milestones_timeline (user_id, project_id, due_date),
  CONSTRAINT fk_project_milestones_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_project_milestones_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE project_activity (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  project_id BIGINT UNSIGNED NOT NULL,
  action     ENUM(
    'project_created','project_updated','project_archived','project_restored',
    'task_created','task_updated','task_completed','task_deleted','task_assigned','task_unassigned',
    'subtask_created','subtask_updated','subtask_deleted',
    'milestone_created','milestone_updated','milestone_completed','milestone_deleted'
  ) NOT NULL,
  summary    VARCHAR(300) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_project_activity_timeline (user_id, project_id, created_at),
  CONSTRAINT fk_project_activity_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_project_activity_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
