/* EduNex Web Push & Notification Click Handler (imported by Workbox Service Worker) */
/* eslint-disable no-restricted-globals */

self.addEventListener('push', function (event) {
  var payload = {};
  if (event && event.data) {
    try {
      payload = event.data.json() || {};
    } catch (_err) {
      try {
        payload = { body: event.data.text() };
      } catch (_textErr) {
        payload = {};
      }
    }
  }

  var title = typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim()
    : 'EduNex Campus Alert';
  var body = typeof payload.body === 'string' && payload.body.trim()
    ? payload.body.trim()
    : 'You have a new campus update in EduNex.';
  var tab = typeof payload.tab === 'string' && payload.tab.trim()
    ? payload.tab.trim()
    : 'overview';
  var itemId = typeof payload.itemId === 'string' ? payload.itemId : '';
  var targetUrl = typeof payload.url === 'string' && payload.url.startsWith('/') && !payload.url.startsWith('//') && !payload.url.startsWith('/\\')
    ? payload.url
    : '/?tab=' + encodeURIComponent(tab);
  var tag = typeof payload.tag === 'string' && payload.tag.trim()
    ? payload.tag.trim()
    : 'edunex-' + tab;

  var options = {
    body: body,
    icon: typeof payload.icon === 'string' && payload.icon ? payload.icon : '/pwa-192x192.png',
    badge: typeof payload.badge === 'string' && payload.badge ? payload.badge : '/notification-badge.png',
    tag: tag,
    renotify: Boolean(payload.renotify),
    silent: Boolean(payload.silent),
    requireInteraction: Boolean(payload.requireInteraction),
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    data: {
      url: targetUrl,
      tab: tab,
      itemId: itemId,
    },
  };

  var badgePromise = Promise.resolve();
  if (typeof payload.badgeCount === 'number' && self.navigator && typeof self.navigator.setAppBadge === 'function') {
    badgePromise = payload.badgeCount > 0
      ? self.navigator.setAppBadge(payload.badgeCount).catch(function () {})
      : self.navigator.clearAppBadge
      ? self.navigator.clearAppBadge().catch(function () {})
      : Promise.resolve();
  }

  var pushSyncSignal = {
    type: 'EDUNEX_PUSH_RECEIVED',
    receivedAt: Date.now(),
    tab: tab,
    itemId: itemId,
    tag: tag,
    title: title,
  };

  if (typeof BroadcastChannel === 'function') {
    try {
      var bc = new BroadcastChannel('edunex-push-sync');
      bc.postMessage(pushSyncSignal);
      bc.close();
    } catch (_bcErr) {
      // Ignore BroadcastChannel issues
    }
  }

  var notifyClientsPromise = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        try {
          clientList[i].postMessage(pushSyncSignal);
        } catch (_msgErr) {
          // Ignore individual client postMessage error
        }
      }
    })
    .catch(function () {});

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      badgePromise,
      notifyClientsPromise,
    ])
  );
});

self.addEventListener('notificationclick', function (event) {
  if (event && event.notification) {
    event.notification.close();
  }

  var data = (event && event.notification && event.notification.data) || {};
  var tab = typeof data.tab === 'string' && data.tab ? data.tab : 'overview';
  var itemId = typeof data.itemId === 'string' ? data.itemId : '';
  var targetPath = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') && !data.url.startsWith('/\\')
    ? data.url
    : '/?tab=' + encodeURIComponent(tab);
  var targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client && client.url && client.url.indexOf(self.location.origin) === 0 && 'focus' in client) {
          return client.focus().then(function (focused) {
            try {
              (focused || client).postMessage({
                type: 'EDUNEX_NOTIFICATION_CLICK',
                syncNow: true,
                tab: tab,
                itemId: itemId,
                url: targetPath,
              });
            } catch (_err) {
              // Ignore postMessage issues
            }
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
