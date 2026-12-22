# Technical Notes

- **Ownership rule:** every query on a user-owned table includes `user_id = req.user.id`. Child rows (subtasks, habit logs, etc.) also carry `user_id`, so ownership checks never need a join. When a request references another record by id (e.g. `project_id` on a task), verify that record belongs to the same user before saving.
- **Dynamic updates:** `updateRow` in `routes/users.js` builds `SET` clauses from keys of a strict zod schema, never from raw request keys. Reuse this pattern for other modules.
- **Errors:** throw `AppError` (or let zod throw). The handler returns `{ error: { code, message, fields? } }` and hides internals in production.
- **Theme:** stored on the user and mirrored in `localStorage` (`havico-theme`) so the first paint is correct before login.
- **API client:** `services/api.js` attaches a fresh Firebase ID token to each request.
- **New module checklist:** migration (if schema changes) → router + zod schemas → mount in `app.js` → page + nav item `enabled: true` → update progress docs.
