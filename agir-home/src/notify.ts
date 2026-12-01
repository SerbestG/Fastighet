/**
 * Notiser i telefonen. Visas när appen ligger i bakgrunden (i förgrunden syns det redan i appen).
 * På iPhone kräver det att Agir Home är tillagd på hemskärmen (iOS 16.4 eller senare).
 * När Agir Hub finns skickar den samma notiser via push även när appen är helt stängd.
 */
export type NotifyKey = 'lacka' | 'las' | 'larm' | 'agir' | 'pris';

export const notifySupported = () => typeof window !== 'undefined' && 'Notification' in window;
export const notifyPermission = (): NotificationPermission | 'unsupported' => (notifySupported() ? Notification.permission : 'unsupported');

export async function askNotify(): Promise<NotificationPermission | 'unsupported'> {
  if (!notifySupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

export async function showNotify(key: NotifyKey, title: string, body: string, opts: { force?: boolean; url?: string } = {}) {
  if (!notifySupported() || Notification.permission !== 'granted') return false;
  if (!opts.force && document.visibilityState === 'visible') return false;
  const o: NotificationOptions = { body, tag: `agir-${key}`, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: opts.url ?? '/' } };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) { await reg.showNotification(title, o); return true; }
    new Notification(title, o);
    return true;
  } catch { return false; }
}
