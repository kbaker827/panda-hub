/**
 * Phone and tablet notifications for alerts, shown while Panda Hub is open or in the background.
 * (iOS and Android stop apps that sit in the background for long; the desktop app and the
 * bridge keep watching all the time.)
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { NotificationAccess } from './types';

export type { NotificationAccess } from './types';

const CHANNEL = 'alerts';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Alerts', importance: Notifications.AndroidImportance.HIGH });
}

export async function notificationAccess(): Promise<NotificationAccess> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'ask';
}

export async function requestNotificationAccess(): Promise<NotificationAccess> {
  await ensureChannel();
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'ask';
}

export async function showNotification(title: string, body: string): Promise<void> {
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null });
}
