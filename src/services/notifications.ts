export type PushPermissionState = NotificationPermission | 'unsupported';

export interface NotificationDiagnostics {
  permission: PushPermissionState;
  supported: boolean;
  inIframe: boolean;
  isSecureContext: boolean;
  serviceWorkerSupported: boolean;
  pushSupported: boolean;
  hasServiceWorker: boolean;
}

export interface ServerPushStatus {
  vapidConfigured: boolean;
  vapidPublicKey: string;
  subscribedCount: number;
  currentDeviceSubscribed: boolean;
}

export function getNotificationPermission(): PushPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function getActiveServiceWorkerRegistration(
  timeoutMs = 1500
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;
    const readyPromise = navigator.serviceWorker.ready.catch(() => null);
    const timeoutPromise = new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), timeoutMs)
    );
    const resolved = await Promise.race([readyPromise, timeoutPromise]);
    return resolved || existing || null;
  } catch {
    return null;
  }
}

export async function getNotificationDiagnostics(): Promise<NotificationDiagnostics> {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const serviceWorkerSupported =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const pushSupported =
    typeof window !== 'undefined' && 'PushManager' in window && serviceWorkerSupported;
  const reg = serviceWorkerSupported ? await getActiveServiceWorkerRegistration(600) : null;

  return {
    permission: getNotificationPermission(),
    supported,
    inIframe: isEmbeddedIframe(),
    isSecureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false,
    serviceWorkerSupported,
    pushSupported,
    hasServiceWorker: Boolean(reg),
  };
}

export async function requestPushPermission(): Promise<PushPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function dispatchCampusPushNotification(
  title: string,
  body: string,
  options?: {
    tab?: string;
    itemId?: string;
    tag?: string;
    url?: string;
    requireInteraction?: boolean;
    renotify?: boolean;
    silent?: boolean;
  }
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const tab = options?.tab || 'overview';
  const tag = options?.tag || `edunex-${tab}`;
  const url = options?.url || `/?tab=${encodeURIComponent(tab)}`;

  try {
    const reg = await getActiveServiceWorkerRegistration(1500);
    if (reg && typeof reg.showNotification === 'function') {
      const notifOptions: NotificationOptions & { renotify?: boolean } = {
        body,
        icon: '/pwa-192x192.png',
        badge: '/notification-badge.png',
        tag,
        silent: Boolean(options?.silent),
        renotify: Boolean(options?.renotify),
        requireInteraction: Boolean(options?.requireInteraction),
        data: {
          tab,
          itemId: options?.itemId || '',
          url,
        },
      };
      await reg.showNotification(title, notifOptions);
      return true;
    }

    const nativeNotification = new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/notification-badge.png',
      tag,
      silent: Boolean(options?.silent),
    });
    nativeNotification.onclick = () => {
      try {
        window.focus();
        window.dispatchEvent(
          new CustomEvent('edunex:notification-click', {
            detail: { tab, itemId: options?.itemId || '' },
          })
        );
      } catch {
        // Ignore window focus restriction
      }
      nativeNotification.close();
    };
    return true;
  } catch {
    return false;
  }
}

export async function syncAppBadge(unreadCount: number): Promise<void> {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (unreadCount > 0 && typeof nav.setAppBadge === 'function') {
      await nav.setAppBadge(unreadCount);
    } else if (unreadCount <= 0 && typeof nav.clearAppBadge === 'function') {
      await nav.clearAppBadge();
    }
  } catch {
    // Badge API optional on some platforms
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getCurrentPushEndpoint(): Promise<string | null> {
  const reg = await getActiveServiceWorkerRegistration(800);
  if (!reg?.pushManager) return null;
  try {
    const existing = await reg.pushManager.getSubscription();
    return existing?.endpoint || null;
  } catch {
    return null;
  }
}

export async function fetchServerPushStatus(token: string | null): Promise<ServerPushStatus | null> {
  if (!token) return null;
  try {
    const currentEndpoint = await getCurrentPushEndpoint();
    const qs = currentEndpoint ? `?endpoint=${encodeURIComponent(currentEndpoint)}` : '';
    const res = await fetch(`/api/notifications/status${qs}`, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerPushStatus;
  } catch {
    return null;
  }
}

export async function registerWebPushSubscription(
  token: string,
  vapidPublicKey: string
): Promise<{ subscribed: boolean; endpoint?: string; reason?: string }> {
  if (!token || !vapidPublicKey) {
    return { subscribed: false, reason: 'VAPID public key is not configured on the server.' };
  }
  if (typeof window === 'undefined' || !('PushManager' in window)) {
    return { subscribed: false, reason: 'PushManager is not supported in this browser.' };
  }
  const reg = await getActiveServiceWorkerRegistration(2500);
  if (!reg?.pushManager) {
    return { subscribed: false, reason: 'Service worker is not active yet.' };
  }

  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { subscribed: false, reason: 'Browser returned an incomplete push subscription.' };
    }
    const res = await fetch('/api/notifications/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : '',
      }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => null)) as { error?: string } | null;
      return { subscribed: false, reason: errData?.error || 'Could not save device push subscription.' };
    }
    return { subscribed: true, endpoint: json.endpoint };
  } catch (err) {
    return {
      subscribed: false,
      reason: err instanceof Error ? err.message : 'Unable to register browser push alerts.',
    };
  }
}

export async function unregisterWebPushSubscription(token: string): Promise<boolean> {
  try {
    const reg = await getActiveServiceWorkerRegistration(1200);
    const sub = await reg?.pushManager?.getSubscription();
    const endpoint = sub?.endpoint;
    if (sub) {
      await sub.unsubscribe().catch(() => false);
    }
    if (endpoint && token) {
      await fetch('/api/notifications/unsubscribe', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ endpoint }),
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function sendServerTestPush(
  token: string,
  payload?: { title?: string; body?: string }
): Promise<{ ok: boolean; sent: number; error?: string }> {
  try {
    const res = await fetch('/api/notifications/test', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload || {}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      sent?: number;
      error?: string;
    };
    if (!res.ok) {
      return { ok: false, sent: 0, error: data.error || 'Server push test failed.' };
    }
    return { ok: Boolean(data.ok), sent: Number(data.sent || 0) };
  } catch (err) {
    return {
      ok: false,
      sent: 0,
      error: err instanceof Error ? err.message : 'Network error sending test push.',
    };
  }
}

export const PUSH_SYNC_CHANNEL_NAME = 'edunex-push-sync';

export interface IncomingPushSyncPayload {
  type: 'EDUNEX_PUSH_RECEIVED' | 'EDUNEX_NOTIFICATION_CLICK';
  receivedAt?: number;
  tab?: string;
  itemId?: string;
  tag?: string;
  title?: string;
  syncNow?: boolean;
}

/**
 * Listens across Service Worker `postMessage`, `BroadcastChannel`, and foreground
 * `edunex:push-received` window events so any incoming FCM/Web Push message
 * immediately triggers a workspace sync and timer reset.
 */
export function subscribeToPushSyncEvents(
  onPushEvent: (payload: IncomingPushSyncPayload) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  let lastSignature = '';
  let lastHandledAt = 0;

  const forward = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Partial<IncomingPushSyncPayload>;
    if (
      msg.type !== 'EDUNEX_PUSH_RECEIVED' &&
      !(msg.type === 'EDUNEX_NOTIFICATION_CLICK' && msg.syncNow !== false)
    ) {
      return;
    }

    const now = Date.now();
    const signature = `${msg.type}:${msg.receivedAt || ''}:${msg.tag || ''}:${msg.itemId || ''}:${msg.tab || ''}`;
    // BroadcastChannel + SW client.postMessage fire together for the same push; coalesce duplicates
    if (signature === lastSignature && now - lastHandledAt < 800) {
      return;
    }
    lastSignature = signature;
    lastHandledAt = now;

    onPushEvent({
      type: msg.type,
      receivedAt: msg.receivedAt,
      tab: typeof msg.tab === 'string' ? msg.tab : undefined,
      itemId: typeof msg.itemId === 'string' ? msg.itemId : undefined,
      tag: typeof msg.tag === 'string' ? msg.tag : undefined,
      title: typeof msg.title === 'string' ? msg.title : undefined,
      syncNow: msg.syncNow,
    });
  };

  const onSwMessage = (evt: MessageEvent) => {
    forward(evt.data);
  };

  const onWindowPush = (evt: Event) => {
    const detail = (evt as CustomEvent<Partial<IncomingPushSyncPayload> | undefined>).detail;
    forward({
      type: 'EDUNEX_PUSH_RECEIVED',
      receivedAt: detail?.receivedAt ?? Date.now(),
      ...(detail || {}),
    });
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', onSwMessage);
  }
  window.addEventListener('edunex:push-received', onWindowPush);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(PUSH_SYNC_CHANNEL_NAME);
      channel.addEventListener('message', (evt) => forward(evt.data));
    } catch {
      channel = null;
    }
  }

  return () => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
    window.removeEventListener('edunex:push-received', onWindowPush);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
    }
  };
}
