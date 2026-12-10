import { useCallback, useEffect, useState } from 'react';
import type { DeviceSource } from '../data/source';
import { notificationAccess, requestNotificationAccess, showNotification, type NotificationAccess } from './index';

export interface AlertNotifications {
  readonly access: NotificationAccess | null;
  request(): Promise<void>;
}

/** Pops up each alert the notification settings allow, once the user has said yes. */
export function useAlertNotifications(source: DeviceSource): AlertNotifications {
  const [access, setAccess] = useState<NotificationAccess | null>(null);

  useEffect(() => {
    let live = true;
    notificationAccess()
      .then((value) => {
        if (live) setAccess(value);
      })
      .catch(() => {
        if (live) setAccess('unsupported');
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (access !== 'granted' || !source.onAlert) return undefined;
    return source.onAlert((alert, notify) => {
      if (notify) showNotification(alert.title, alert.body).catch(() => undefined);
    });
  }, [access, source]);

  const request = useCallback(async () => {
    setAccess(await requestNotificationAccess().catch((): NotificationAccess => 'unsupported'));
  }, []);

  return { access, request };
}
