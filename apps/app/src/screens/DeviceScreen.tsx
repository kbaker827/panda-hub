import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction } from '../components/confirm';
import { DEVICE_LABELS, FAMILY_LABELS, catalogEntry, deviceWebUrl, type Command, type DeviceView } from '@panda-hub/core';
import { Badge, Segmented, formatAgo } from '../components/ui';
import { DeviceWebPage } from '../components/DeviceWebPage';
import type { DevicesApi } from '../data/useDevices';
import { BreathPanel } from '../panels/BreathPanel';
import { DragonBreathPanel } from '../panels/DragonBreathPanel';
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

type Tab = 'web' | 'controls';

const TABS: readonly { readonly value: Tab; readonly label: string }[] = [
  { value: 'web', label: 'Web page' },
  { value: 'controls', label: 'Controls' },
];

/** A device opens on its own web page; Panda Hub's controls, history and settings are one tap away. */
export function DeviceScreen({ api, device, onBack }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [tab, setTab] = useState<Tab>('web');
  const url = deviceWebUrl(device.host);

  return (
    <View style={styles.screen}>
      <View style={styles.bar}>
        <View style={styles.barRow}>
          <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
            <Text style={styles.backText}>← {FAMILY_LABELS[catalogEntry(device.kind).family].title} devices</Text>
          </Pressable>
          {tab === 'web' ? (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(url)} style={styles.back}>
              <Text style={styles.backText}>Open in browser ↗</Text>
            </Pressable>
          ) : null}
        </View>
        {tab === 'web' ? (
          <Text style={styles.webTitle} numberOfLines={1}>
            {device.name}
          </Text>
        ) : null}
        <Segmented options={TABS} value={tab} color={colors.ink} onChange={setTab} />
      </View>
      {tab === 'web' ? (
        <DeviceWebPage key={url} url={url} deviceName={device.name} onUseControls={() => setTab('controls')} />
      ) : (
        <ControlsView api={api} device={device} onBack={onBack} />
      )}
    </View>
  );
}

function ControlsView({ api, device, onBack }: Props) {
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
        {device.state.kind === 'dragonbreath' ? <DragonBreathPanel state={device.state} /> : null}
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
  screen: { flex: 1 },
  bar: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm, maxWidth: 720, width: '100%', alignSelf: 'center' },
  barRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.md },
  webTitle: { fontFamily: fonts.body, fontSize: 18, fontWeight: '700', color: colors.ink },
  back: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  backText: { fontFamily: fonts.mono, fontSize: 14, color: colors.ink },
  header: { gap: space.xs },
  kind: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1.6, textTransform: 'uppercase', fontWeight: '700' },
  title: { fontFamily: fonts.body, fontSize: 28, fontWeight: '700', color: colors.ink },
  locked: { opacity: 0.45 },
  seen: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
});
