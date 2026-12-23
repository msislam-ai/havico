import { createApp } from './app.js';
import { isMockDb } from './config/db.js';
import { env } from './config/env.js';
import { startReminderWorker } from './services/reminderWorker.js';

createApp().listen(env.port, '0.0.0.0', () => {
  console.log(`Havico listening on http://0.0.0.0:${env.port} (${env.nodeEnv})`);
  if (!isMockDb) {
    startReminderWorker();
  }
});
