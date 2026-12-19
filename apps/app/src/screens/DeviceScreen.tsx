import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction } from '../components/confirm';
import { FAMILY_LABELS, catalogEntry, deviceWebUrl, familyAmong, u1ScreenUrl, type Command, type DeviceKind, type DeviceView } from '@panda-hub/core';
import { Badge, Disclosure, Segmented, formatAgo } from '../components/ui';
import { DeviceWebPage } from '../components/DeviceWebPage';
import { U1Screen } from '../components/U1Screen';
import type { DevicesApi } from '../data/useDevices';
import { BreathPanel } from '../panels/BreathPanel';
import { DragonBreathPanel } from '../panels/DragonBreathPanel';
import { InfoPanel } from '../panels/InfoPanel';
import { StatusPanel } from '../panels/StatusPanel';
import { PopStatusPanel } from '../panels/PopStatusPanel';
import { PwrPanel } from '../panels/PwrPanel';
import { SenseProPanel } from '../panels/SenseProPanel';
import { U1Panel } from '../panels/U1Panel';
import { FirmwareCard } from '../components/FirmwareCard';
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

type Tab = 'screen' | 'web' | 'controls';

/** A device opens on its own web page (a U1 with Paxx firmware on its touchscreen); Panda Hub's controls, history and settings are one tap away. */
export function DeviceScreen({ api, device, onBack }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [chosenTab, setTab] = useState<Tab | null>(null);
  const remoteScreen = device.state.kind === 'u1' ? device.state.remoteScreen : null;
  const firstTab: Tab = remoteScreen === null ? 'web' : 'screen';
  const tab = chosenTab === null || (chosenTab === 'screen' && remoteScreen === null) ? firstTab : chosenTab;
  const url = deviceWebUrl(device.host);
  // Not every device takes commands; don't promise controls that aren't there.
  const otherTab = catalogEntry(device.kind).controllable ? 'Controls' : 'Details';
  const family = familyAmong(device.kind, api.devices.map((item) => item.kind));

  return (
    <View style={styles.screen}>
      <View style={styles.bar}>
        <View style={styles.barRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${FAMILY_LABELS[family].title} devices`} onPress={onBack} style={styles.back} hitSlop={8}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
            {device.name}
          </Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Open in browser" onPress={() => void Linking.openURL(tab === 'screen' && remoteScreen === 'on' ? u1ScreenUrl(device.host) : url)} style={[styles.back, styles.open]} hitSlop={8}>
            <Text style={styles.openText}>↗</Text>
          </Pressable>
        </View>
        <Segmented
          options={[
            ...(remoteScreen === null ? [] : [{ value: 'screen' as const, label: 'Screen' }]),
            { value: 'web', label: 'Web page' },
            { value: 'controls', label: otherTab },
          ]}
          value={tab}
          color={colors.ink}
          onChange={setTab}
        />
      </View>
      {tab === 'screen' ? (
        <U1Screen host={device.host} deviceName={device.name} on={remoteScreen === 'on'} otherTab={otherTab} onOtherTab={() => setTab('controls')} />
      ) : tab === 'web' ? (
        <DeviceWebPage key={url} url={url} deviceName={device.name} otherTab={otherTab} onOtherTab={() => setTab('controls')} />
      ) : (
        <ControlsView api={api} device={device} onBack={onBack} onOpenScreen={() => setTab('screen')} />
      )}
    </View>
  );
}

/** Kinds with no readings or controls of their own, so their details start open. */
const DETAILS_ONLY: readonly DeviceKind[] = ['knomi', 'knomi3d', 'popknomi', 'touch', 'unknown'];

function ControlsView({ api, device, onBack, onOpenScreen }: Props & { readonly onOpenScreen: () => void }) {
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
      {offline ? (
        <View style={styles.header}>
          <Badge label={device.status === 'connecting' ? 'Connecting… controls paused' : 'Offline, retrying. Controls paused'} color={colors.warn} />
          {device.lastMessageAt !== null ? (
            <Text style={styles.seen}>Last update {formatAgo(device.lastMessageAt, now)}. The readings below are from then.</Text>
          ) : null}
        </View>
      ) : null}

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

      <FirmwareCard source={api.source} device={device} onOpenScreen={onOpenScreen} />

      <HistoryCard source={api.source} deviceId={device.id} deviceName={device.name} color={accent.strong} />

      <Disclosure label="Name, alerts and device details" startOpen={DETAILS_ONLY.includes(device.kind)}>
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
      </Disclosure>
    </ScrollView>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: space.xl * 2, gap: space.lg, maxWidth: 720, width: '100%', alignSelf: 'center' },
  screen: { flex: 1 },
  bar: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.md, gap: space.md, maxWidth: 720, width: '100%', alignSelf: 'center' },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  back: { width: 40, minHeight: 44, justifyContent: 'center' },
  backText: { fontFamily: fonts.body, fontSize: 34, lineHeight: 38, color: colors.ink },
  open: { alignItems: 'flex-end' },
  openText: { fontFamily: fonts.body, fontSize: 20, color: colors.ink },
  header: { gap: space.xs },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.body, fontSize: 18, fontWeight: '700', color: colors.ink },
  locked: { opacity: 0.45 },
  seen: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
});
