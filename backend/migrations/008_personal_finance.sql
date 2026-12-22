ALTER TABLE transactions
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'BDT' AFTER amount,
  ADD COLUMN notes TEXT NULL AFTER description,
  ADD KEY idx_txn_user_currency_date (user_id, currency, txn_date);

ALTER TABLE budgets
  DROP INDEX uq_budget_user_cat_month,
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'BDT' AFTER amount,
  ADD UNIQUE KEY uq_budget_user_cat_month_currency (user_id, category, month, currency);

CREATE TABLE finance_categories (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  type       ENUM('income','expense') NOT NULL,
  name       VARCHAR(60) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_finance_category_user_type_name (user_id, type, name),
  CONSTRAINT fk_finance_categories_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
