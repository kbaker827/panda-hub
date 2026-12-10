import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction } from '../components/confirm';
import { DEVICE_LABELS, FAMILY_LABELS, catalogEntry, type Command, type DeviceView } from '@panda-hub/core';
import { Badge, formatAgo } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import { BreathPanel } from '../panels/BreathPanel';
import { InfoPanel } from '../panels/InfoPanel';
import { StatusPanel } from '../panels/StatusPanel';
import { PopStatusPanel } from '../panels/PopStatusPanel';
import { PwrPanel } from '../panels/PwrPanel';
import { SenseProPanel } from '../panels/SenseProPanel';
import { U1Panel } from '../panels/U1Panel';
import { HistoryCard } from '../components/HistoryCard';
import { BreathWithPrintCard, PowerOffAfterDryingCard, PowerOffAfterPrintCard, PowerOffAtTimeCard } from '../components/AutomationCards';
import { MuteAlertsCard } from '../components/AlertSettingsCard';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly api: DevicesApi;
  readonly device: DeviceView;
  readonly onBack: () => void;
}

export function DeviceScreen({ api, device, onBack }: Props) {
  const { colors, kindColors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const send = (build: () => readonly Command[]) => void api.send(device.id, build);
  const accent = kindColors[device.kind];
  const offline = device.status !== 'open';
  // Tick while offline so "last update" stays current even though no messages arrive.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!offline) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [offline]);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Text style={styles.backText}>← {FAMILY_LABELS[catalogEntry(device.kind).family].title} devices</Text>
      </Pressable>
      <View style={styles.header}>
        <Text style={[styles.kind, { color: accent.strong }]}>{DEVICE_LABELS[device.kind]}</Text>
        <Text style={styles.title}>{device.name}</Text>
        {offline ? <Badge label={device.status === 'connecting' ? 'Connecting… controls paused' : 'Offline, retrying. Controls paused'} color={colors.warn} /> : null}
        {offline && device.lastMessageAt !== null ? (
          <Text style={styles.seen}>Last update {formatAgo(device.lastMessageAt, now)}. The readings below are from then.</Text>
        ) : null}
      </View>

      <View
        pointerEvents={offline ? 'none' : 'auto'}
        aria-disabled={offline}
        accessibilityState={{ disabled: offline }}
        style={offline ? styles.locked : null}
      >
        {device.state.kind === 'breath' ? <BreathPanel state={device.state} send={send} /> : null}
        {device.state.kind === 'status' ? <StatusPanel state={device.state} send={send} /> : null}
        {device.state.kind === 'popstatus' ? <PopStatusPanel state={device.state} send={send} /> : null}
        {device.state.kind === 'pwr' ? <PwrPanel state={device.state} send={send} /> : null}
        {device.state.kind === 'sensepro' ? <SenseProPanel state={device.state} /> : null}
        {device.state.kind === 'u1' ? <U1Panel state={device.state} /> : null}
      </View>

      {device.state.kind === 'pwr' && api.source.saveAutomations ? (
        <>
          <PowerOffAfterPrintCard source={api.source} pwr={device} printers={api.devices.filter((item) => item.kind === 'u1')} />
          <PowerOffAfterDryingCard source={api.source} pwr={device} breaths={api.devices.filter((item) => item.kind === 'breath')} />
          <PowerOffAtTimeCard source={api.source} pwr={device} printers={api.devices.filter((item) => item.kind === 'u1')} />
        </>
      ) : null}
      {device.state.kind === 'breath' && api.source.saveAutomations ? (
        <BreathWithPrintCard source={api.source} breath={device} printers={api.devices.filter((item) => item.kind === 'u1')} />
      ) : null}

      <HistoryCard source={api.source} deviceId={device.id} deviceName={device.name} color={accent.strong} />

      <MuteAlertsCard source={api.source} deviceId={device.id} deviceName={device.name} />

      <InfoPanel
        device={device}
        send={send}
        onRename={(name) => api.rename(device.id, name)}
        onRemove={() =>
          confirmAction('Forget device', `Forget ${device.name}? You can add it again later.`, 'Forget', () => {
            onBack();
            void api.remove(device.id);
          })
        }
      />
    </ScrollView>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  page: { padding: space.lg, gap: space.lg, maxWidth: 720, width: '100%', alignSelf: 'center' },
  back: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  backText: { fontFamily: fonts.mono, fontSize: 14, color: colors.ink },
  header: { gap: space.xs },
  kind: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1.6, textTransform: 'uppercase', fontWeight: '700' },
  title: { fontFamily: fonts.body, fontSize: 28, fontWeight: '700', color: colors.ink },
  locked: { opacity: 0.45 },
  seen: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
});
