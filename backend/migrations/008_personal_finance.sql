
-- 1. Create a separate index for the foreign key
ALTER TABLE budgets
  ADD KEY idx_budgets_user_id (user_id);

-- 2. Add currency
ALTER TABLE budgets
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'BDT';

-- 3. Drop the old unique index
ALTER TABLE budgets
  DROP INDEX uq_budget_user_cat_month;

-- 4. Create the new currency-aware unique index
ALTER TABLE budgets
  ADD UNIQUE KEY uq_budget_user_cat_month_currency
  (user_id, category, month, currency);

-- =====================================================
-- 5. Add currency to budgets
-- =====================================================

ALTER TABLE budgets
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'BDT';


-- =====================================================
-- 6. Create new budget unique index
-- =====================================================

ALTER TABLE budgets
  ADD UNIQUE KEY uq_budget_user_cat_month_currency
  (user_id, category, month, currency);


-- =====================================================
-- 7. Create finance_categories
-- =====================================================

CREATE TABLE finance_categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  type ENUM('income','expense') NOT NULL,
  name VARCHAR(60) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),

  UNIQUE KEY uq_finance_category_user_type_name
    (user_id, type, name),

  CONSTRAINT fk_finance_categories_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
