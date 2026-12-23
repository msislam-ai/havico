
-- =====================================================
-- HAVICO STUDY TRACKER MIGRATION
-- TiDB recovery after partial migration
-- Previously applied changes are intentionally skipped.
-- =====================================================

-- Add study widget for existing users.
-- The NOT EXISTS condition prevents duplicate widgets.

INSERT INTO user_widgets
  (user_id, widget_key, position, visible)
SELECT
  u.id,
  'study',
  COALESCE(MAX(w.position) + 1, 0),
  IF(u.primary_category = 'student', 1, 0)
FROM users u
LEFT JOIN user_widgets w
  ON w.user_id = u.id
WHERE NOT EXISTS (
  SELECT 1
  FROM user_widgets existing
  WHERE existing.user_id = u.id
    AND existing.widget_key = 'study'
)
GROUP BY u.id, u.primary_category;
