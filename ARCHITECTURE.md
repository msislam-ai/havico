# Havico Architecture

## Stack
- **Frontend:** React 18 + Vite, React Router, Context API, plain CSS design tokens, lucide-react. Recharts and date-fns are added in the phase that first needs them (analytics, calendar).
- **Auth:** Firebase Authentication only (email/password + Google). The browser gets an ID token; the API verifies it with Firebase Admin.
- **Backend:** Node + Express REST API under `/api`. Zod validation, helmet, CORS allow-list, rate limiting, parameterised mysql2 queries.
- **Database:** MySQL 8. `users.firebase_uid` links a Firebase identity to the app profile. Passwords are never stored.

## Request flow
1. Browser signs in with Firebase, then calls the API with `Authorization: Bearer <ID token>`.
2. `requireAuth` verifies the token, finds (or creates on first sight) the MySQL user, and sets `req.user`.
3. Every query filters by `req.user.id`. The user id is never read from the body, URL or query string.

## Key decisions
- **User row is created lazily on the first authenticated call**, in one transaction with preferences and default widgets. No separate "register" endpoint can be abused or forgotten.
- **Streaks are computed, not stored** (habits, recovery). Stored counters drift when logs are edited.
- **Study time is derived from `focus_sessions`** linked to a subject, so there is one source of truth. `study_sessions` only holds *planned* blocks.
- **Dashboard personalisation:** primary category picks the default widget order/visibility in `user_widgets`; nothing is ever locked.
- **Timestamps in UTC, DATE columns in the user's local calendar day.** The API returns DATE/TIME as plain strings (`dateStrings`) to avoid timezone shifts.
- **Recovery data is private by construction:** only queried by owner id, excluded from global search, and notification text never includes the challenge name.
- **AI is optional:** a future `services/assistant` module will sit behind a feature flag and read the same REST data. No module depends on it.

## Folder structure
```
backend/
  migrations/001_init.sql      initial schema (25 tables)
  migrations/002_focus_timer_state.sql active timer state (one row per user)
  migrations/003_habit_details.sql adds habit description, color and icon
  src/config/                  env, db pool, firebase admin
  src/middleware/              auth, validate, errorHandler
  src/routes/                  one router per module (users, tasks, focus sessions, habits)
  src/services/                widget presets and timer/habit date calculations
  src/utils/                   errors, migrate runner
frontend/src/
  components/ui/               Button, Field, Card, Modal, Dropdown, Skeleton, EmptyState, Badge
  components/tasks/            reusable task form and dashboard widget
  components/focus/            compact focus dashboard widget
  components/habits/           reusable habit form and dashboard widget
  context/                     AuthContext, ToastContext
                               FocusTimerContext (shared, recoverable timer)
  layouts/                     AppLayout (sidebar/topbar/bottom nav), AuthLayout
  pages/                       auth/, Onboarding, Dashboard, Focus, Tasks, Habits, Profile, Settings
  services/                    api (fetch + token), firebase
  styles/                      tokens, base, components, layout
```

## Planned API (per module, all under `/api`, all authenticated)
| Module | Endpoints |
|---|---|
| users (done) | `GET/PATCH /users/me`, `PATCH /users/me/preferences`, `POST /users/me/onboarding`, `GET/PUT /users/me/widgets` |
| tasks (done) | `GET/POST /tasks`, `GET/PATCH/DELETE /tasks/:id`, `PATCH /tasks/:id/status`, `GET /tasks/stats` |
| focus (done) | `POST /focus-sessions`, `GET /focus-sessions/active`, `POST /focus-sessions/active/{pause,resume,complete,cancel}`, `GET /focus-sessions/history`, `GET /focus-sessions/stats` |
| habits (done) | `GET/POST /habits`, `GET /habits/today`, `GET /habits/stats?month`, `GET /habits/history?month`, `GET/PATCH/DELETE /habits/:id`, `GET /habits/:id/stats`, `PATCH /habits/:id/archive`, `POST/DELETE /habits/:id/check-ins[/:date]` |
| projects | CRUD `/projects`; task subtasks and project links remain planned |
| schedule | CRUD `/schedules`, `GET /schedules/day?date`, conflict check on write |
| study/exams | CRUD `/subjects`, `/topics`, `/study-sessions`, `/exams`; `POST /exams/:id/tasks` (syllabus to tasks) |
| notes | CRUD `/notes` + search, pin/favorite/archive |
| recovery | CRUD `/recovery`, `POST /recovery/:id/checkin`, `/relapse`, `/restart` |
| goals | CRUD `/goals`, `/goals/:id/milestones` |
| finance | CRUD `/transactions`, `/budgets`, `/savings-goals`, `GET /finance/summary?month` |
| events | CRUD `/events` |
| calendar/search | `GET /calendar?from&to` (union of schedules, tasks, exams, events), `GET /search?q` |
| notifications | `GET /notifications`, `PATCH /notifications/:id/read` |
| insights/export | `GET /insights`, `GET /export/:type` |

## Roadmap
1. **Done:** schema, API skeleton, auth, design system, shell, onboarding, profile, settings, widget layout.
2. **In progress:** Tasks, Focus Timer and Habit Tracking modules implemented; project management and a floating mini timer remain planned.
3. Schedule + unified Calendar, Study + Exams.
4. Notes, Recovery, Goals.
5. Finance, Events, Notifications, Analytics/insights, global search, export.
6. Integration pass, QA, deployment guide.

## Technical risks
- **Timer accuracy:** store `startedAt` + accumulated paused time, derive remaining time on every tick; persist to localStorage so refresh and tab sleep are safe.
- **Timer recovery:** active/paused timer state is persisted once per state transition; the browser recalculates from absolute timestamps and reconciles on visibility/refresh.
- **Timezones:** user timezone lives on the profile; "today" is computed server-side for that zone for stats and streaks.
- **Habit streaks:** daily/selected-day streaks count scheduled days only; weekly-goal streaks count consecutive weeks meeting the target. `habit_logs` remains the source of truth.
- **Rich-text notes:** content is HTML, so it must be sanitised on the server before storage and again on render.
- **Free-tier hosting:** MySQL options with free tiers are limited; the deployment phase will compare them.
