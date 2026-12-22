CREATE TABLE IF NOT EXISTS savings_goals (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(160) NOT NULL,
  target_amount DECIMAL(14,2) NOT NULL,
  saved_amount  DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  currency      CHAR(3) NOT NULL DEFAULT 'BDT',
  deadline      DATE NULL,
  goal_id       BIGINT UNSIGNED NULL,
  archived_at   DATETIME NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_savings_user (user_id),
  KEY idx_savings_user_archive_deadline (user_id, archived_at, deadline),
  CONSTRAINT fk_savings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_savings_goal FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'savings_goals' AND COLUMN_NAME = 'currency') > 0,
  'SELECT 1',
  'ALTER TABLE savings_goals ADD COLUMN currency CHAR(3) NOT NULL DEFAULT ''BDT'' AFTER saved_amount'
);
PREPARE havico_migration FROM @ddl;
EXECUTE havico_migration;
DEALLOCATE PREPARE havico_migration;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'savings_goals' AND COLUMN_NAME = 'archived_at') > 0,
  'SELECT 1',
  'ALTER TABLE savings_goals ADD COLUMN archived_at DATETIME NULL AFTER goal_id'
);
PREPARE havico_migration FROM @ddl;
EXECUTE havico_migration;
DEALLOCATE PREPARE havico_migration;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transactions' AND COLUMN_NAME = 'savings_goal_id') > 0,
  'SELECT 1',
  'ALTER TABLE transactions ADD COLUMN savings_goal_id BIGINT UNSIGNED NULL AFTER txn_date'
);
PREPARE havico_migration FROM @ddl;
EXECUTE havico_migration;
DEALLOCATE PREPARE havico_migration;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'savings_goals'
     AND INDEX_NAME = 'idx_savings_user_archive_deadline') > 0,
  'SELECT 1',
  'ALTER TABLE savings_goals ADD KEY idx_savings_user_archive_deadline (user_id, archived_at, deadline)'
);
PREPARE havico_migration FROM @ddl;
EXECUTE havico_migration;
DEALLOCATE PREPARE havico_migration;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transactions'
     AND INDEX_NAME = 'idx_txn_user_savings_goal') > 0,
  'SELECT 1',
  'ALTER TABLE transactions ADD KEY idx_txn_user_savings_goal (user_id, savings_goal_id)'
);
PREPARE havico_migration FROM @ddl;
EXECUTE havico_migration;
DEALLOCATE PREPARE havico_migration;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transactions'
     AND COLUMN_NAME = 'savings_goal_id' AND REFERENCED_TABLE_NAME = 'savings_goals') > 0,
  'SELECT 1',
  'ALTER TABLE transactions ADD CONSTRAINT fk_txn_savings_goal FOREIGN KEY (savings_goal_id) REFERENCES savings_goals(id) ON DELETE SET NULL'
);
PREPARE havico_migration FROM @ddl;
EXECUTE havico_migration;
DEALLOCATE PREPARE havico_migration;
