INSERT IGNORE INTO user_widgets (user_id, widget_key, position, visible)
SELECT u.id, 'recovery', COALESCE(MAX(w.position), 0) + 1, 0
FROM users u
LEFT JOIN user_widgets w ON w.user_id = u.id
GROUP BY u.id;
