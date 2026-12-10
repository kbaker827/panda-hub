import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Alert } from '@panda-hub/core';
import type { DeviceSource } from '../data/source';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { Card, SectionLabel, formatAgo } from './ui';

const SHOWN = 5;

/** Recent alerts from the bridge: drying done, prints finished, devices offline, automations. */
export function AlertsCard({ source }: { source: DeviceSource }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [alerts, setAlerts] = useState<readonly Alert[]>([]);

  useEffect(() => {
    if (!source.alerts || !source.onAlert) return undefined;
    let live = true;
    source
      .alerts()
      .then((list) => {
        if (live) setAlerts(list);
      })
      .catch(() => undefined); // An older bridge has no alerts; the card stays hidden.
    const leave = source.onAlert((alert) => setAlerts((list) => [alert, ...list.filter((item) => item.id !== alert.id)].slice(0, 50)));
    return () => {
      live = false;
      leave();
    };
  }, [source]);

  if (alerts.length === 0) return null;
  const tone = (alert: Alert) =>
    alert.kind === 'sensor-fault' || alert.kind === 'print-failed' || alert.kind === 'offline' ? colors.danger : colors.ok;
  return (
    <Card>
      <SectionLabel>Recent alerts</SectionLabel>
      {alerts.slice(0, SHOWN).map((alert) => (
        <View key={alert.id} style={styles.item} accessibilityRole="text">
          <View style={[styles.dot, { backgroundColor: tone(alert) }]} />
          <View style={styles.text}>
            <Text style={styles.title}>
              {alert.title} <Text style={styles.when}>· {formatAgo(alert.at)}</Text>
            </Text>
            <Text style={styles.body}>{alert.body}</Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    item: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
    dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5, borderWidth: 1.5, borderColor: colors.line },
    text: { flex: 1, gap: 2 },
    title: { fontFamily: fonts.body, fontSize: 14, fontWeight: '700', color: colors.ink },
    when: { fontWeight: '400', color: colors.inkSoft },
    body: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
  });
