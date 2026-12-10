/**
 * granted: alerts pop up. ask: not decided yet. denied: turned off in the system settings.
 * elsewhere: something else shows them (the desktop app does its own). unsupported: no notifications here.
 */
export type NotificationAccess = 'granted' | 'ask' | 'denied' | 'elsewhere' | 'unsupported';
