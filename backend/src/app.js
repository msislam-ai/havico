import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env, isProd } from './config/env.js';
import { getDatabaseStatus, isMockDb, pool } from './config/db.js';
import usersRouter from './routes/users.js';
import tasksRouter from './routes/tasks.js';
import focusSessionsRouter from './routes/focusSessions.js';
import habitsRouter from './routes/habits.js';
import eventsRouter from './routes/events.js';
import schedulesRouter from './routes/schedules.js';
import calendarRouter from './routes/calendar.js';
import notificationsRouter from './routes/notifications.js';
import pushSubscriptionsRouter from './routes/pushSubscriptions.js';
import recoveryRouter from './routes/recovery.js';
import financeRouter from './routes/finance.js';
import savingsGoalsRouter from './routes/savingsGoals.js';
import productivityRouter from './routes/productivity.js';
import searchRouter from './routes/search.js';
import projectsRouter from './routes/projects.js';
import goalsRouter from './routes/goals.js';
import studyRouter from './routes/study.js';
import examsRouter from './routes/exams.js';
import notesRouter from './routes/notes.js';
import plannerRouter from './routes/planner.js';
import dailyReviewsRouter from './routes/dailyReviews.js';
import dashboardRouter from './routes/dashboard.js';
import rewardsRouter from './routes/rewards.js';
import assistantRouter from './routes/assistant.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // correct client IPs behind a hosting proxy (rate limiting)

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors((req, cb) => {
      const origin = req.header('Origin');
      const corsOptions = {
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowedHeaders: ['Content-Type', 'Authorization'],
      };
      if (!origin || env.corsOrigins.includes(origin)) {
        return cb(null, { ...corsOptions, origin: true });
      }
      try {
        const originUrl = new URL(origin);
        const host = req.get('x-forwarded-host') || req.get('host');
        if (host && originUrl.host === host) {
          return cb(null, { ...corsOptions, origin: true });
        }
        if ((!isProd || isMockDb) && (
          originUrl.hostname === 'localhost' ||
          originUrl.hostname === '127.0.0.1' ||
          originUrl.hostname.endsWith('.run.app')
        )) {
          return cb(null, { ...corsOptions, origin: true });
        }
      } catch {
        // invalid Origin header
      }
      return cb(null, { ...corsOptions, origin: false });
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', ...getDatabaseStatus() });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'down', db_configured: getDatabaseStatus().db_configured });
    }
  });

  // Tighter limit on the identity/profile endpoints.
  app.use(
    '/api/users',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false }),
    usersRouter
  );
  app.use('/api/daily-reviews', dailyReviewsRouter);
  app.use(
    '/api/tasks',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    tasksRouter
  );
  app.use(
    '/api/planner',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }),
    plannerRouter
  );
  app.use(
    '/api/focus-sessions',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    focusSessionsRouter
  );
  app.use(
    '/api/habits',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    habitsRouter
  );
  app.use(
    '/api/recovery',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    recoveryRouter
  );
  app.use(
    '/api/finance/savings-goals',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    savingsGoalsRouter
  );
  app.use(
    '/api/finance',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    financeRouter
  );
  app.use(
    '/api/productivity',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }),
    productivityRouter
  );
  app.use(
    '/api/dashboard',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    dashboardRouter
  );
  app.use(
    '/api/rewards',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    rewardsRouter
  );
  app.use(
    '/api/search',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }),
    searchRouter
  );
  app.use(
    '/api/projects',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    projectsRouter
  );
  app.use(
    '/api/goals',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    goalsRouter
  );
  app.use(
    '/api/study',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    studyRouter
  );
  app.use(
    '/api/exams',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    examsRouter
  );
  app.use(
    '/api/notes',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    notesRouter
  );
  app.use('/api/calendar', calendarRouter);
  app.use(
    '/api/events',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    eventsRouter
  );
  app.use(
    '/api/schedules',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    schedulesRouter
  );
  app.use(
    '/api/notifications',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }),
    notificationsRouter
  );
  app.use(
    '/api/push-subscriptions',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }),
    pushSubscriptionsRouter
  );
  app.use(
    '/api/assistant',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }),
    assistantRouter
  );

  const frontendDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist, {
      setHeaders(res, filePath) {
        if (filePath.endsWith(`${path.sep}index.html`)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/assets/')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
