
-- =====================================================
-- HAVICO: NOTE FOLDERS MIGRATION
-- TiDB-compatible version
-- =====================================================

-- 1. CREATE NOTE FOLDERS TABLE

CREATE TABLE IF NOT EXISTS note_folders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  color VARCHAR(9) NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),

  UNIQUE KEY uq_note_folders_user_name (user_id, name),

  KEY idx_note_folders_user_sort
    (user_id, sort_order, name),

  CONSTRAINT fk_note_folders_user
    FOREIGN KEY (user_id)
    REFERENCES users(id)
    ON DELETE CASCADE

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- 2. ADD FOLDER ID TO NOTES

ALTER TABLE notes
  ADD COLUMN folder_id BIGINT UNSIGNED NULL;


-- 3. ADD CONTENT VERSION TO NOTES

ALTER TABLE notes
  ADD COLUMN content_version INT UNSIGNED NOT NULL DEFAULT 1;


-- 4. ADD NOTES FOLDER INDEX

ALTER TABLE notes
  ADD KEY idx_notes_user_folder
  (user_id, folder_id, archived, updated_at);


-- 5. ADD FOLDER FOREIGN KEY

ALTER TABLE notes
  ADD CONSTRAINT fk_notes_folder
  FOREIGN KEY (folder_id)
  REFERENCES note_folders(id)
  ON DELETE SET NULL;


-- =====================================================
-- END OF MIGRATION 013
-- =====================================================
