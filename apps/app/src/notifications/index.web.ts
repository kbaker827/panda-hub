/** Browser notifications for alerts, while the Panda Hub page is open. */
import type { NotificationAccess } from './types';

export type { NotificationAccess } from './types';

/** The desktop app shows alerts itself, so its page doesn't add a second copy. */
function inDesktopApp(): boolean {
  return typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent);
}

function toAccess(permission: NotificationPermission): NotificationAccess {
  return permission === 'granted' ? 'granted' : permission === 'denied' ? 'denied' : 'ask';
}

export async function notificationAccess(): Promise<NotificationAccess> {
  if (inDesktopApp()) return 'elsewhere';
  if (typeof Notification === 'undefined') return 'unsupported';
  return toAccess(Notification.permission);
}

export async function requestNotificationAccess(): Promise<NotificationAccess> {
  if (inDesktopApp()) return 'elsewhere';
  if (typeof Notification === 'undefined') return 'unsupported';
  return toAccess(await Notification.requestPermission());
}

export async function showNotification(title: string, body: string): Promise<void> {
  if (inDesktopApp() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  new Notification(title, { body, icon: '/favicon.ico', tag: `${title}-${body}`.slice(0, 64) });
}
