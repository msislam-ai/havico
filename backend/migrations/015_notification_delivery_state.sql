ALTER TABLE reminder_deliveries
  MODIFY COLUMN status ENUM('pending','sent','failed','cancelled') NOT NULL DEFAULT 'pending';
