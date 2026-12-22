import { createApp } from './app.js';
import { env } from './config/env.js';
import { startReminderWorker } from './services/reminderWorker.js';

createApp().listen(env.port, () => {
  console.log(`Havico API listening on http://localhost:${env.port} (${env.nodeEnv})`);
  startReminderWorker();
});
