import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
} from 'firebase/auth';

const appletConfigModules = import.meta.glob('../../../firebase-applet-config.json', {
  eager: true,
  import: 'default',
});
const appletConfig = Object.values(appletConfigModules)[0] || {};

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  ...((import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId)
    ? { messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId }
    : {}),
  appId: import.meta.env.VITE_FIREBASE_APP_ID || appletConfig.appId,
};

export const firebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId
);
export const firebaseMessagingConfigured = Boolean(
  firebaseConfigured && firebaseConfig.messagingSenderId && import.meta.env.VITE_FIREBASE_VAPID_KEY
);

function createAuth(app) {
  if (!app) return null;
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

// Authentication and push delivery use Firebase; application data remains behind the MySQL API.
const app = firebaseConfigured ? initializeApp(firebaseConfig) : null;
export const auth = createAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const firebaseAppInstance = app;
