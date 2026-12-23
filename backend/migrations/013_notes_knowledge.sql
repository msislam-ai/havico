CREATE TABLE note_folders (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(100) NOT NULL,
  color       VARCHAR(9) NULL,
  sort_order  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_note_folders_user_name (user_id, name),
  KEY idx_note_folders_user_sort (user_id, sort_order, name),
  CONSTRAINT fk_note_folders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE notes
  ADD COLUMN folder_id BIGINT UNSIGNED NULL AFTER category,
  ADD COLUMN content_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER folder_id,
  ADD KEY idx_notes_user_folder (user_id, folder_id, archived, updated_at),
  ADD CONSTRAINT fk_notes_folder FOREIGN KEY (folder_id) REFERENCES note_folders(id) ON DELETE SET NULL;
