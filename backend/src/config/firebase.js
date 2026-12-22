import fs from 'node:fs';
import admin from 'firebase-admin';
import { env } from './env.js';

let app;

function loadCredential() {
  const { serviceAccountJson, serviceAccountPath } = env.firebase;
  if (serviceAccountJson) return admin.credential.cert(JSON.parse(serviceAccountJson));
  if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
    return admin.credential.cert(JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8')));
  }
  return null;
}

/** Lazily initialised so the API can boot (e.g. for /health) before credentials exist. */
function firebaseApp() {
  if (!app) {
    const credential = loadCredential();
    if (!credential) {
      throw new Error(
        'Firebase Admin credentials missing. Set FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON.'
      );
    }
    app = admin.initializeApp({ credential });
  }
  return app;
}

export const firebaseAuth = () => admin.auth(firebaseApp());
export const firebaseMessaging = () => admin.messaging(firebaseApp());
