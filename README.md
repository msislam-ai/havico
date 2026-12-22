# Havico

Build Better Habits. Manage Money. Live Smarter.

## Run locally
**Prerequisites:** Node 20+, MySQL 8, a Firebase project with Email/Password and Google sign-in enabled.

1. **Database**
   ```sql
   CREATE DATABASE havico CHARACTER SET utf8mb4;
   CREATE USER 'havico'@'localhost' IDENTIFIED BY 'your-password';
   GRANT ALL ON havico.* TO 'havico'@'localhost';
   ```
2. **Backend**
   ```bash
   cd backend
   cp .env.example .env      # fill DB_* and point FIREBASE_SERVICE_ACCOUNT_PATH at your service-account JSON
   npm install
   npm run migrate
   npm run dev               # http://localhost:4000/api/health
   ```
   Service account: Firebase console → Project settings → Service accounts → Generate new private key. Keep it out of git.
3. **Frontend**
   ```bash
   cd frontend
   cp .env.example .env      # Firebase web app values (Project settings → Your apps)
   npm install
   npm run dev               # http://localhost:5173
   ```
4. In Firebase console → Authentication → Settings → Authorized domains, make sure `localhost` is listed.

## Smart Scheduler
The authenticated `/calendar` page combines events, recurring routines, and read-only task/exam deadlines. The backend migration `backend/migrations/004_smart_scheduler.sql` is additive and must be applied before using scheduler APIs:

```bash
cd backend
npm run migrate
```

Reminder inbox entries are handled by the API process's background worker. Browser push is opt-in and additionally requires `VITE_FIREBASE_MESSAGING_SENDER_ID` and `VITE_FIREBASE_VAPID_KEY` in the frontend build configuration, plus the existing Firebase Admin service-account configuration on the backend. Push notifications require HTTPS (except localhost), browser permission, supported browser/OS features, valid Firebase configuration, and a running backend worker; delivery is best-effort and is not guaranteed while the browser or device is unavailable.

The worker stores reminder jobs and per-device delivery attempts in MySQL. Keep the migration applied on the production database and run at least one continuously available API process for reminders to be generated and sent.

See `ARCHITECTURE.md`, `DEVELOPMENT_PROGRESS.md` and `KNOWN_ISSUES.md`.
