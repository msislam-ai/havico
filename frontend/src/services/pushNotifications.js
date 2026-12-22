import { api } from './api';
import {
  firebaseAppInstance,
  firebaseConfig,
  firebaseMessagingConfigured,
} from './firebase';

async function messagingSdk() {
  if (!firebaseMessagingConfigured || !firebaseAppInstance) {
    throw new Error('Push reminders are not configured for this Havico deployment.');
  }
  const sdk = await import('firebase/messaging');
  if (!(await sdk.isSupported())) {
    throw new Error('Push reminders are not supported by this browser.');
  }
  return sdk;
}

async function serviceWorkerRegistration() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('This browser does not support service workers.');
  }
  const config = encodeURIComponent(JSON.stringify(firebaseConfig));
  return navigator.serviceWorker.register(`/firebase-messaging-sw.js?config=${config}`, { scope: '/' });
}

export async function registerPushSubscription() {
  if (!('Notification' in window)) throw new Error('This browser does not support notifications.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');

  const { getMessaging, getToken } = await messagingSdk();
  const registration = await serviceWorkerRegistration();
  const token = await getToken(getMessaging(firebaseAppInstance), {
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
    serviceWorkerRegistration: registration,
  });
  if (!token) throw new Error('Firebase did not provide a push subscription token.');
  await api.post('/push-subscriptions', { token });
}

export async function removePushSubscription() {
  const { deleteToken, getMessaging, getToken } = await messagingSdk();
  const registration = await serviceWorkerRegistration();
  const messaging = getMessaging(firebaseAppInstance);
  const token = await getToken(messaging, {
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
    serviceWorkerRegistration: registration,
  });
  if (token) {
    await api.post('/push-subscriptions/remove', { token });
    await deleteToken(messaging);
  }
}

export async function listenForForegroundPush(onMessage) {
  const { getMessaging, onMessage: subscribe } = await messagingSdk();
  return subscribe(getMessaging(firebaseAppInstance), onMessage);
}
