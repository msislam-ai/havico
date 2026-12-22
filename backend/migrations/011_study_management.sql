ALTER TABLE study_subjects
  ADD COLUMN description TEXT NULL AFTER name,
  ADD COLUMN priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium' AFTER color,
  ADD COLUMN daily_target_min SMALLINT UNSIGNED NULL AFTER weekly_target_min;

ALTER TABLE study_topics
  ADD COLUMN description TEXT NULL AFTER title,
  ADD COLUMN priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium' AFTER status,
  ADD COLUMN progress_percent TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER priority;

UPDATE study_topics
SET progress_percent = CASE status
  WHEN 'done' THEN 100
  WHEN 'in_progress' THEN 50
  ELSE 0
END;

ALTER TABLE user_preferences
  ADD COLUMN daily_study_target_min SMALLINT UNSIGNED NOT NULL DEFAULT 60 AFTER daily_focus_target_min,
  ADD COLUMN weekly_study_target_min SMALLINT UNSIGNED NOT NULL DEFAULT 300 AFTER daily_study_target_min;

ALTER TABLE focus_timer_state
  ADD COLUMN subject_id BIGINT UNSIGNED NULL AFTER title,
  ADD COLUMN topic_id BIGINT UNSIGNED NULL AFTER subject_id,
  ADD COLUMN study_notes VARCHAR(500) NULL AFTER topic_id,
  ADD CONSTRAINT fk_focus_timer_state_subject FOREIGN KEY (subject_id) REFERENCES study_subjects(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_focus_timer_state_topic FOREIGN KEY (topic_id) REFERENCES study_topics(id) ON DELETE SET NULL;

ALTER TABLE focus_sessions
  ADD COLUMN study_notes VARCHAR(500) NULL AFTER topic_id,
  ADD KEY idx_focus_user_subject_started (user_id, subject_id, started_at);

INSERT INTO user_widgets (user_id, widget_key, position, visible)
SELECT u.id, 'study', COALESCE(MAX(w.position) + 1, 0), IF(u.primary_category = 'student', 1, 0)
FROM users u
LEFT JOIN user_widgets w ON w.user_id = u.id
WHERE NOT EXISTS (
  SELECT 1 FROM user_widgets existing
  WHERE existing.user_id = u.id AND existing.widget_key = 'study'
)
GROUP BY u.id, u.primary_category;
