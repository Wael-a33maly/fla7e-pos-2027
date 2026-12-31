export const SW_UPDATE_EVENT = 'a33maly:sw-update-available';
export const SW_BG_SYNC_FLUSH_EVENT = 'a33maly:bg-sync-flush';
export const SW_NOTIFICATION_CLICK_EVENT = 'a33maly:notification-click';
export const SW_PUSH_SUB_CHANGED_EVENT = 'a33maly:push-subscription-changed';

export async function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          window.dispatchEvent(new CustomEvent(SW_UPDATE_EVENT));
        }
      });
    });

    if (registration.waiting) {
      window.dispatchEvent(new CustomEvent(SW_UPDATE_EVENT));
    }

    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'SW_UPDATE_AVAILABLE') {
        window.dispatchEvent(new CustomEvent(SW_UPDATE_EVENT));
      } else if (msg.type === 'BACKGROUND_SYNC_FLUSH') {
        window.dispatchEvent(new CustomEvent(SW_BG_SYNC_FLUSH_EVENT, { detail: msg }));
      } else if (msg.type === 'NOTIFICATION_CLICK') {
        window.dispatchEvent(new CustomEvent(SW_NOTIFICATION_CLICK_EVENT, { detail: msg }));
      } else if (msg.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        window.dispatchEvent(new CustomEvent(SW_PUSH_SUB_CHANGED_EVENT, { detail: msg }));
      }
    });

    return registration;
  } catch {
    return null;
  }
}

export async function registerBackgroundSyncTag(tag = 'sync-state-patch'): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register: (name: string) => Promise<void> };
    };
    if (reg.sync && typeof reg.sync.register === 'function') {
      await reg.sync.register(tag);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}
