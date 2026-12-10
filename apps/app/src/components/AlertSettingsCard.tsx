/**
 * Which alerts pop up as notifications: per kind, quiet hours, and a mute per device.
 * Every alert still shows under "Recent alerts".
 */
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ALERT_KINDS, type AlertKind, type AlertSettings } from '@panda-hub/core';
import type { DeviceSource } from '../data/source';
import { errorMessage } from '../data/source';
import type { AlertNotifications } from '../notifications/useAlertNotifications';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { Button, Card, SectionLabel, Segmented, Stepper } from './ui';

const KIND_LABELS: Record<AlertKind, string> = {
  'print-done': 'Print finished',
  'print-failed': 'Print failed or cancelled',
  'drying-done': 'Drying finished',
  'sensor-fault': 'Heater sensor fault',
  offline: 'Device offline',
  automation: 'Automations',
};

const ON_OFF = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
] as const;

function useAlertSettings(source: DeviceSource) {
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!source.alertSettings) return undefined;
    let live = true;
    source
      .alertSettings()
      .then((value) => {
        if (live) setSettings(value);
      })
      .catch(() => undefined); // An older bridge has no settings; the card stays hidden.
    return () => {
      live = false;
    };
  }, [source]);

  const save = useCallback(
    async (next: AlertSettings) => {
      if (!source.saveAlertSettings) return;
      const before = settings;
      setSettings(next);
      setStatus(null);
      try {
        setSettings(await source.saveAlertSettings(next));
      } catch (error) {
        setSettings(before);
        setStatus(errorMessage(error));
      }
    },
    [source, settings],
  );

  return { settings, status, save };
}

const ACCESS_TEXT = {
  granted: 'Alerts pop up on this device while Panda Hub is open.',
  ask: 'Allow notifications to have alerts pop up on this device.',
  denied: 'Notifications are turned off for Panda Hub in your system or browser settings.',
  elsewhere: 'The desktop app shows alerts as system notifications.',
  unsupported: "This browser can't show notifications.",
} as const;

/** In the Menu: notification permission, which kinds notify, and quiet hours. */
export function AlertSettingsCard({ source, notifications }: { source: DeviceSource; notifications: AlertNotifications }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { settings, status, save } = useAlertSettings(source);
  if (!settings) return null;
  const quiet = settings.quietHours;
  const hourOf = (time: string) => Number(time.split(':')[0]);
  const at = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

  return (
    <Card>
      <SectionLabel>Notifications</SectionLabel>
      {notifications.access ? <Text style={styles.help}>{ACCESS_TEXT[notifications.access]}</Text> : null}
      {notifications.access === 'ask' ? <Button label="Allow notifications" tone="primary" onPress={() => void notifications.request()} /> : null}
      {ALERT_KINDS.map((kind) => (
        <View key={kind} style={styles.row}>
          <Text style={styles.label}>{KIND_LABELS[kind]}</Text>
          <View style={styles.choice}>
            <Segmented
              options={ON_OFF}
              value={settings.kinds[kind] ? 'on' : 'off'}
              color={colors.ink}
              onChange={(value) => void save({ ...settings, kinds: { ...settings.kinds, [kind]: value === 'on' } })}
            />
          </View>
        </View>
      ))}
      <View style={styles.row}>
        <Text style={styles.label}>Quiet hours</Text>
        <View style={styles.choice}>
          <Segmented
            options={ON_OFF}
            value={quiet ? 'on' : 'off'}
            color={colors.ink}
            onChange={(value) => void save({ ...settings, quietHours: value === 'on' ? { start: '22:00', end: '07:00' } : null })}
          />
        </View>
      </View>
      {quiet ? (
        <>
          <Stepper
            label="Quiet from"
            value={hourOf(quiet.start)}
            unit=":00"
            min={0}
            max={23}
            onChange={(hour) => {
              if (at(hour) !== quiet.end) void save({ ...settings, quietHours: { ...quiet, start: at(hour) } });
            }}
          />
          <Stepper
            label="Until"
            value={hourOf(quiet.end)}
            unit=":00"
            min={0}
            max={23}
            onChange={(hour) => {
              if (at(hour) !== quiet.start) void save({ ...settings, quietHours: { ...quiet, end: at(hour) } });
            }}
          />
          <Text style={styles.help}>No pop-ups between these times. A heater sensor fault still notifies.</Text>
        </>
      ) : null}
      <Text style={styles.help}>Every alert still shows under Recent alerts. Mute a single device on its own page.</Text>
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </Card>
  );
}

/** On a device page: stop this device's alerts from popping up. */
export function MuteAlertsCard({ source, deviceId, deviceName }: { source: DeviceSource; deviceId: string; deviceName: string }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { settings, status, save } = useAlertSettings(source);
  if (!settings) return null;
  const muted = settings.mutedDevices.includes(deviceId);
  return (
    <Card>
      <SectionLabel>Notifications for this device</SectionLabel>
      <Segmented
        options={[
          { value: 'on', label: 'Notify me' },
          { value: 'off', label: 'Muted' },
        ]}
        value={muted ? 'off' : 'on'}
        color={colors.ink}
        onChange={(value) =>
          void save({
            ...settings,
            mutedDevices: value === 'off' ? [...settings.mutedDevices.filter((id) => id !== deviceId), deviceId] : settings.mutedDevices.filter((id) => id !== deviceId),
          })
        }
      />
      <Text style={styles.help}>{muted ? `${deviceName}'s alerts still show under Recent alerts, without popping up.` : `Alerts from ${deviceName} pop up as notifications.`}</Text>
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
    label: { flex: 1, minWidth: 140, fontFamily: fonts.body, fontSize: 14, color: colors.ink },
    choice: { width: 160 },
    help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
    status: { fontFamily: fonts.body, fontSize: 13, color: colors.danger },
  });
