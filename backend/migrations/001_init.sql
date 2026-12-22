-- Havico initial schema (MySQL 8+, InnoDB, utf8mb4)
-- Every user-owned table carries user_id with ON DELETE CASCADE.
-- Timestamps are stored in UTC. DATE columns hold the user's local calendar date.

CREATE TABLE users (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  firebase_uid     VARCHAR(128) NOT NULL,
  email            VARCHAR(255) NULL,
  full_name        VARCHAR(120) NULL,
  photo_url        VARCHAR(500) NULL,
  timezone         VARCHAR(64) NOT NULL DEFAULT 'UTC',
  theme            ENUM('light','dark','system') NOT NULL DEFAULT 'system',
  primary_category ENUM('personal','student','freelancer','developer','business','event_manager','general') NOT NULL DEFAULT 'general',
  interests        JSON NULL,
  onboarded        TINYINT(1) NOT NULL DEFAULT 0,
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_firebase_uid (firebase_uid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE user_preferences (
  user_id                 BIGINT UNSIGNED NOT NULL,
  currency                CHAR(3) NOT NULL DEFAULT 'BDT',
  daily_focus_target_min  SMALLINT UNSIGNED NOT NULL DEFAULT 120,
  pomodoro_focus_min      SMALLINT UNSIGNED NOT NULL DEFAULT 25,
  short_break_min         SMALLINT UNSIGNED NOT NULL DEFAULT 5,
  long_break_min          SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  long_break_every        TINYINT UNSIGNED NOT NULL DEFAULT 4,
  sound_enabled           TINYINT(1) NOT NULL DEFAULT 1,
  week_starts_on          TINYINT UNSIGNED NOT NULL DEFAULT 6, -- 0=Sun ... 6=Sat
  created_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_prefs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE user_widgets (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  widget_key  VARCHAR(40) NOT NULL,
  position    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  visible     TINYINT(1) NOT NULL DEFAULT 1,
  size        ENUM('sm','md','lg') NOT NULL DEFAULT 'md',
  PRIMARY KEY (id),
  UNIQUE KEY uq_widget_user_key (user_id, widget_key),
  CONSTRAINT fk_widgets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE projects (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(160) NOT NULL,
  description TEXT NULL,
  status      ENUM('planning','active','on_hold','completed','archived') NOT NULL DEFAULT 'active',
  priority    ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
  color       VARCHAR(9) NULL,
  deadline    DATE NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_projects_user_status (user_id, status),
  CONSTRAINT fk_projects_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE goals (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  title         VARCHAR(200) NOT NULL,
  description   TEXT NULL,
  category      VARCHAR(60) NULL,
  start_date    DATE NULL,
  deadline      DATE NULL,
  target_value  DECIMAL(14,2) NULL,
  current_value DECIMAL(14,2) NOT NULL DEFAULT 0,
  unit          VARCHAR(30) NULL,
  status        ENUM('active','completed','paused','abandoned') NOT NULL DEFAULT 'active',
  completed_at  DATETIME NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_goals_user_status (user_id, status),
  CONSTRAINT fk_goals_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE goal_milestones (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  goal_id      BIGINT UNSIGNED NOT NULL,
  title        VARCHAR(200) NOT NULL,
  target_value DECIMAL(14,2) NULL,
  due_date     DATE NULL,
  completed_at DATETIME NULL,
  sort_order   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_milestones_goal (goal_id),
  CONSTRAINT fk_milestones_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_milestones_goal FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE study_subjects (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  name           VARCHAR(120) NOT NULL,
  color          VARCHAR(9) NULL,
  weekly_target_min SMALLINT UNSIGNED NULL,
  archived       TINYINT(1) NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_subjects_user (user_id, archived),
  CONSTRAINT fk_subjects_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE study_topics (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  subject_id   BIGINT UNSIGNED NOT NULL,
  parent_id    BIGINT UNSIGNED NULL,            -- chapter -> topic nesting
  title        VARCHAR(200) NOT NULL,
  status       ENUM('not_started','in_progress','done') NOT NULL DEFAULT 'not_started',
  sort_order   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_topics_subject (subject_id, status),
  CONSTRAINT fk_topics_user    FOREIGN KEY (user_id)    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_topics_subject FOREIGN KEY (subject_id) REFERENCES study_subjects(id) ON DELETE CASCADE,
  CONSTRAINT fk_topics_parent  FOREIGN KEY (parent_id)  REFERENCES study_topics(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE events (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  title       VARCHAR(200) NOT NULL,
  description TEXT NULL,
  category    ENUM('birthday','meeting','university','personal','deadline','appointment','other') NOT NULL DEFAULT 'personal',
  location    VARCHAR(255) NULL,
  starts_at   DATETIME NOT NULL,
  ends_at     DATETIME NULL,
  all_day     TINYINT(1) NOT NULL DEFAULT 0,
  recurrence  ENUM('none','daily','weekly','monthly','yearly') NOT NULL DEFAULT 'none',
  recurrence_until DATE NULL,
  remind_before_min SMALLINT UNSIGNED NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_events_user_start (user_id, starts_at),
  CONSTRAINT fk_events_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tasks (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  project_id    BIGINT UNSIGNED NULL,
  goal_id       BIGINT UNSIGNED NULL,
  topic_id      BIGINT UNSIGNED NULL,             -- tasks generated from exam syllabus / study topics
  title         VARCHAR(255) NOT NULL,
  description   TEXT NULL,
  status        ENUM('todo','in_progress','in_review','completed') NOT NULL DEFAULT 'todo',
  priority      ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
  category      VARCHAR(60) NULL,
  tags          JSON NULL,
  due_date      DATE NULL,
  estimated_min SMALLINT UNSIGNED NULL,
  completed_at  DATETIME NULL,
  sort_order    INT NOT NULL DEFAULT 0,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_tasks_user_status (user_id, status),
  KEY idx_tasks_user_due (user_id, due_date),
  KEY idx_tasks_project (project_id),
  CONSTRAINT fk_tasks_user    FOREIGN KEY (user_id)    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_tasks_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_tasks_goal    FOREIGN KEY (goal_id)    REFERENCES goals(id) ON DELETE SET NULL,
  CONSTRAINT fk_tasks_topic   FOREIGN KEY (topic_id)   REFERENCES study_topics(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE subtasks (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  task_id    BIGINT UNSIGNED NOT NULL,
  title      VARCHAR(255) NOT NULL,
  done       TINYINT(1) NOT NULL DEFAULT 0,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_subtasks_task (task_id),
  CONSTRAINT fk_subtasks_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_subtasks_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE notes (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  title       VARCHAR(255) NOT NULL DEFAULT 'Untitled',
  content     MEDIUMTEXT NULL,                    -- sanitized HTML from the rich-text editor
  category    VARCHAR(60) NULL,
  tags        JSON NULL,
  pinned      TINYINT(1) NOT NULL DEFAULT 0,
  favorite    TINYINT(1) NOT NULL DEFAULT 0,
  archived    TINYINT(1) NOT NULL DEFAULT 0,
  project_id  BIGINT UNSIGNED NULL,
  task_id     BIGINT UNSIGNED NULL,
  subject_id  BIGINT UNSIGNED NULL,
  goal_id     BIGINT UNSIGNED NULL,
  event_id    BIGINT UNSIGNED NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_notes_user_state (user_id, archived, pinned),
  FULLTEXT KEY ft_notes_search (title, content),
  CONSTRAINT fk_notes_user    FOREIGN KEY (user_id)    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_notes_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
  CONSTRAINT fk_notes_task    FOREIGN KEY (task_id)    REFERENCES tasks(id) ON DELETE SET NULL,
  CONSTRAINT fk_notes_subject FOREIGN KEY (subject_id) REFERENCES study_subjects(id) ON DELETE SET NULL,
  CONSTRAINT fk_notes_goal    FOREIGN KEY (goal_id)    REFERENCES goals(id) ON DELETE SET NULL,
  CONSTRAINT fk_notes_event   FOREIGN KEY (event_id)   REFERENCES events(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE schedules (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  title        VARCHAR(200) NOT NULL,
  category     ENUM('study','university','work','exercise','personal','sleep','other') NOT NULL DEFAULT 'other',
  subject_id   BIGINT UNSIGNED NULL,
  task_id      BIGINT UNSIGNED NULL,
  start_time   TIME NOT NULL,
  end_time     TIME NOT NULL,
  -- recurrence: one-off on `date`, or repeating on days_of_week (bitmask Sun=1 ... Sat=64)
  date         DATE NULL,
  days_of_week TINYINT UNSIGNED NULL,
  active_from  DATE NULL,
  active_until DATE NULL,
  remind_before_min SMALLINT UNSIGNED NULL,
  notes        VARCHAR(500) NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_schedules_user_date (user_id, date),
  CONSTRAINT fk_schedules_user    FOREIGN KEY (user_id)    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_schedules_subject FOREIGN KEY (subject_id) REFERENCES study_subjects(id) ON DELETE SET NULL,
  CONSTRAINT fk_schedules_task    FOREIGN KEY (task_id)    REFERENCES tasks(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE focus_sessions (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL,
  mode            ENUM('focus','short_break','long_break') NOT NULL DEFAULT 'focus',
  title           VARCHAR(200) NULL,
  planned_seconds INT UNSIGNED NOT NULL,
  actual_seconds  INT UNSIGNED NOT NULL DEFAULT 0,
  status          ENUM('completed','abandoned') NOT NULL,
  started_at      DATETIME NOT NULL,
  ended_at        DATETIME NOT NULL,
  task_id         BIGINT UNSIGNED NULL,
  project_id      BIGINT UNSIGNED NULL,
  subject_id      BIGINT UNSIGNED NULL,
  topic_id        BIGINT UNSIGNED NULL,
  schedule_id     BIGINT UNSIGNED NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_focus_user_started (user_id, started_at),
  CONSTRAINT fk_focus_user     FOREIGN KEY (user_id)     REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_focus_task     FOREIGN KEY (task_id)     REFERENCES tasks(id) ON DELETE SET NULL,
  CONSTRAINT fk_focus_project  FOREIGN KEY (project_id)  REFERENCES projects(id) ON DELETE SET NULL,
  CONSTRAINT fk_focus_subject  FOREIGN KEY (subject_id)  REFERENCES study_subjects(id) ON DELETE SET NULL,
  CONSTRAINT fk_focus_topic    FOREIGN KEY (topic_id)    REFERENCES study_topics(id) ON DELETE SET NULL,
  CONSTRAINT fk_focus_schedule FOREIGN KEY (schedule_id) REFERENCES schedules(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Planned study blocks. Actual time is derived from focus_sessions with the same subject, so nothing is duplicated.
CREATE TABLE study_sessions (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  subject_id    BIGINT UNSIGNED NOT NULL,
  topic_id      BIGINT UNSIGNED NULL,
  planned_date  DATE NOT NULL,
  planned_min   SMALLINT UNSIGNED NOT NULL,
  status        ENUM('planned','done','skipped') NOT NULL DEFAULT 'planned',
  notes         VARCHAR(500) NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_study_sessions_user_date (user_id, planned_date),
  CONSTRAINT fk_study_sessions_user    FOREIGN KEY (user_id)    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_study_sessions_subject FOREIGN KEY (subject_id) REFERENCES study_subjects(id) ON DELETE CASCADE,
  CONSTRAINT fk_study_sessions_topic   FOREIGN KEY (topic_id)   REFERENCES study_topics(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE exams (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  subject_id   BIGINT UNSIGNED NULL,
  title        VARCHAR(200) NOT NULL,
  exam_date    DATE NOT NULL,
  exam_time    TIME NULL,
  location     VARCHAR(255) NULL,
  syllabus     TEXT NULL,
  preparation  ENUM('not_started','in_progress','ready') NOT NULL DEFAULT 'not_started',
  notes        TEXT NULL,
  remind_days_before TINYINT UNSIGNED NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_exams_user_date (user_id, exam_date),
  CONSTRAINT fk_exams_user    FOREIGN KEY (user_id)    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_exams_subject FOREIGN KEY (subject_id) REFERENCES study_subjects(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE habits (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  name         VARCHAR(160) NOT NULL,
  category     VARCHAR(60) NULL,
  kind         ENUM('build','reduce') NOT NULL DEFAULT 'build',
  frequency    ENUM('daily','weekly','days') NOT NULL DEFAULT 'daily',
  days_of_week TINYINT UNSIGNED NULL,            -- bitmask when frequency = 'days'
  weekly_target TINYINT UNSIGNED NULL,           -- times per week when frequency = 'weekly'
  goal_id      BIGINT UNSIGNED NULL,
  remind_time  TIME NULL,
  archived     TINYINT(1) NOT NULL DEFAULT 0,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_habits_user (user_id, archived),
  CONSTRAINT fk_habits_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_habits_goal FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Streaks are computed from logs, never stored, so they can't drift.
CREATE TABLE habit_logs (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  habit_id   BIGINT UNSIGNED NOT NULL,
  log_date   DATE NOT NULL,
  value      DECIMAL(10,2) NOT NULL DEFAULT 1,
  note       VARCHAR(300) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_habit_log_day (habit_id, log_date),
  KEY idx_habit_logs_user_date (user_id, log_date),
  CONSTRAINT fk_habit_logs_user  FOREIGN KEY (user_id)  REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_habit_logs_habit FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Private by design: only ever queried with the verified user's id; names are never used in notifications or search.
CREATE TABLE recovery_challenges (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(160) NOT NULL,
  start_date    DATE NOT NULL,
  target_days   SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  status        ENUM('active','completed','archived') NOT NULL DEFAULT 'active',
  attempt       SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  completed_at  DATETIME NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_recovery_user (user_id, status),
  CONSTRAINT fk_recovery_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE recovery_logs (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  challenge_id BIGINT UNSIGNED NOT NULL,
  log_date     DATE NOT NULL,
  type         ENUM('checkin','relapse') NOT NULL DEFAULT 'checkin',
  journal      TEXT NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_recovery_logs_challenge (challenge_id, log_date),
  CONSTRAINT fk_recovery_logs_user      FOREIGN KEY (user_id)      REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_recovery_logs_challenge FOREIGN KEY (challenge_id) REFERENCES recovery_challenges(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE transactions (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  type           ENUM('income','expense') NOT NULL,
  amount         DECIMAL(14,2) NOT NULL,
  category       VARCHAR(60) NOT NULL,
  payment_method VARCHAR(40) NULL,
  description    VARCHAR(300) NULL,
  txn_date       DATE NOT NULL,
  savings_goal_id BIGINT UNSIGNED NULL,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_txn_user_date (user_id, txn_date),
  KEY idx_txn_user_type_cat (user_id, type, category),
  CONSTRAINT fk_txn_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_txn_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE budgets (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  category     VARCHAR(60) NOT NULL,             -- an expense category, or '*' for the overall monthly budget
  month        CHAR(7) NOT NULL,                 -- YYYY-MM
  amount       DECIMAL(14,2) NOT NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_budget_user_cat_month (user_id, category, month),
  CONSTRAINT fk_budgets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE savings_goals (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(160) NOT NULL,
  target_amount DECIMAL(14,2) NOT NULL,
  saved_amount  DECIMAL(14,2) NOT NULL DEFAULT 0,
  deadline      DATE NULL,
  goal_id       BIGINT UNSIGNED NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_savings_user (user_id),
  CONSTRAINT fk_savings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_savings_goal FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE transactions
  ADD CONSTRAINT fk_txn_savings FOREIGN KEY (savings_goal_id) REFERENCES savings_goals(id) ON DELETE SET NULL;

CREATE TABLE notifications (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  type         ENUM('exam','task','event','habit','schedule','budget','system') NOT NULL DEFAULT 'system',
  title        VARCHAR(200) NOT NULL,
  body         VARCHAR(500) NULL,
  link         VARCHAR(200) NULL,
  ref_key      VARCHAR(80) NULL,                 -- dedupe key, e.g. "exam:12:3d"
  due_at       DATETIME NULL,
  read_at      DATETIME NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_notif_user_ref (user_id, ref_key),
  KEY idx_notif_user_unread (user_id, read_at),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE daily_reviews (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  review_date  DATE NOT NULL,
  mood         TINYINT UNSIGNED NULL,            -- 1-5
  reflection   TEXT NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_review_user_date (user_id, review_date),
  CONSTRAINT fk_reviews_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
