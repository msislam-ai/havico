-- Additive, non-destructive migration: store provider metadata and token usage on AI assistant messages.
-- Separate ALTER statements ensure compatibility with TiDB Cloud Serverless.
ALTER TABLE ai_messages ADD COLUMN provider VARCHAR(40) NULL;
ALTER TABLE ai_messages ADD COLUMN model VARCHAR(120) NULL;
ALTER TABLE ai_messages ADD COLUMN latency_ms INT UNSIGNED NULL;
ALTER TABLE ai_messages ADD COLUMN prompt_tokens INT UNSIGNED NULL;
ALTER TABLE ai_messages ADD COLUMN completion_tokens INT UNSIGNED NULL;
