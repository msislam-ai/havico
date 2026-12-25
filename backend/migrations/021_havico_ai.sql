-- Non-destructive additive migration: Havico AI conversations, messages, and confirmation queue.
-- All records are strictly scoped to users(id) with ON DELETE CASCADE for full account isolation.

CREATE TABLE IF NOT EXISTS ai_conversations (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  title      VARCHAR(160) NOT NULL DEFAULT 'New conversation',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ai_conversations_user_updated (user_id, updated_at),
  CONSTRAINT fk_ai_conversations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_messages (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_id   BIGINT UNSIGNED NOT NULL,
  user_id           BIGINT UNSIGNED NOT NULL,
  role              ENUM('user','assistant','system') NOT NULL,
  content           MEDIUMTEXT NOT NULL,
  tool_actions_json JSON NULL,
  links_json        JSON NULL,
  client_request_id VARCHAR(100) NULL,
  created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_messages_user_client_req (user_id, client_request_id),
  KEY idx_ai_messages_conv_created (conversation_id, created_at, id),
  KEY idx_ai_messages_user (user_id),
  CONSTRAINT fk_ai_messages_conversation FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_messages_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_pending_confirmations (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL,
  conversation_id BIGINT UNSIGNED NOT NULL,
  tool_name       VARCHAR(80) NOT NULL,
  summary         VARCHAR(500) NOT NULL,
  args_json       JSON NOT NULL,
  impact_json     JSON NULL,
  risk_level      ENUM('delete','bulk','financial') NOT NULL,
  status          ENUM('pending','confirmed','cancelled','expired','failed') NOT NULL DEFAULT 'pending',
  result_json     JSON NULL,
  idempotency_key VARCHAR(120) NOT NULL,
  expires_at      DATETIME NOT NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at     DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_confirmations_user_idem (user_id, idempotency_key),
  KEY idx_ai_confirmations_conv_status (conversation_id, status, expires_at),
  KEY idx_ai_confirmations_user_status (user_id, status),
  CONSTRAINT fk_ai_confirmations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_confirmations_conversation FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
