importScripts('https://www.gstatic.com/firebasejs/10.14.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.0/firebase-messaging-compat.js');

const config = new URLSearchParams(self.location.search).get('config');
if (!config) throw new Error('Missing Firebase configuration for push messaging');

firebase.initializeApp(JSON.parse(config));
const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  self.registration.showNotification('Havico reminder', {
    body: 'A scheduled activity is coming up.',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    data: { route: payload?.data?.route || '/calendar' },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.route || '/calendar', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.navigate(destination);
      await existing.focus();
    } else {
      await self.clients.openWindow(destination);
    }
  })());
});
