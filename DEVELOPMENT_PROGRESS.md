# Development Progress

## Phase 1: Planning: done
Architecture, schema, API plan and roadmap in `ARCHITECTURE.md`.

## Phase 2: Design system and shell: done
Tokens (light/dark), Button, Field, Card, Badge, Modal/ConfirmDialog, Dropdown, Toasts, Skeleton, EmptyState. Collapsible sidebar, topbar with theme toggle and account menu, mobile bottom nav.

## Phase 3: Authentication: built, not tested end to end
Register, login, logout, forgot password, Google sign-in, protected routes, persistent session, lazy MySQL profile creation, onboarding, profile, settings, dashboard widget show/hide/reorder.
Verified: backend boots, rejects missing/invalid tokens safely, frontend production build passes.
**Not verified:** anything needing real Firebase credentials or a MySQL server (see KNOWN_ISSUES.md).

## Phase 4: Core modules: in progress
Tasks: task CRUD API and dashboard widget implemented using the existing `tasks` table; no schema migration was needed. The task page, dashboard widget, search/filters/sorting, and completion summary are integrated.
Focus Timer: authenticated session API, active timer state, absolute-deadline timer recovery, pause/resume, focus page, and dashboard widget implemented. Migration `002_focus_timer_state.sql` creates one active/paused state per user; completed and abandoned history remains in `focus_sessions`.
Habit Tracking: authenticated CRUD, archive/delete, timezone-based check-ins, daily history, schedule-aware streaks, weekly/monthly progress, habit page and dashboard quick-check-in widget implemented. Existing `habits` and `habit_logs` tables are reused; migration `003_habit_details.sql` adds description, color and icon.
Verified: frontend production build; backend syntax checks; habit schedule, streak, weekly quota, date-boundary and timer unit tests.
Not verified end to end: applying migrations to live MySQL, Firebase-authenticated CRUD, database persistence, duplicate-check-in handling and cross-user isolation against a running database. Browser behavior has build coverage only.
Next: project management and task relationships.
