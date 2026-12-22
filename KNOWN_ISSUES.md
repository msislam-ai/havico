# Known Issues and Unfinished Work

## Unverified (needs your environment)
- The migrations (`npm run migrate`), including `002_focus_timer_state.sql` and `003_habit_details.sql`, have **not** been run against the live database. Review on first application.
- Auth flows (register, login, Google, reset, token verification, first-login profile creation) have **not been exercised** against real Firebase.
- The authenticated API routes (`/api/users/*`, `/api/tasks/*`, `/api/focus-sessions/*`, and `/api/habits/*`) are untested against a live database.
- Timer calculation and timezone unit tests exist; session persistence, concurrent-start behavior, and user isolation still need integration tests against configured MySQL/Firebase.
- UI was build-checked only, not viewed in a browser.

## Limitations
- Profile image is a pasted URL. Uploads need a storage service (Firebase is auth-only by design).
- Sidebar lists upcoming modules as disabled with a "Soon" badge. Tasks, Focus Timer and Habits are active; other dashboard widgets retain their "coming soon" state until those modules exist.
- Global search, notifications bell and the command menu are not built, so they are not shown.
- Email verification is not enforced on sign-up.
- Rate limiting is per-IP in memory (fine for one instance; use a shared store if scaled out).

## Planned
Everything in the roadmap after Phase 3 (see `ARCHITECTURE.md`).
