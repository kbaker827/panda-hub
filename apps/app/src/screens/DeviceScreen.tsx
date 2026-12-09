import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction } from '../components/confirm';
import { DEVICE_LABELS, FAMILY_LABELS, catalogEntry, type Command, type DeviceView } from '@panda-hub/core';
import { Badge } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import { BreathPanel } from '../panels/BreathPanel';
import { InfoPanel } from '../panels/InfoPanel';
import { StatusPanel } from '../panels/StatusPanel';
import { PopStatusPanel } from '../panels/PopStatusPanel';
import { PwrPanel } from '../panels/PwrPanel';
import { SenseProPanel } from '../panels/SenseProPanel';
import { U1Panel } from '../panels/U1Panel';
import { colors, fonts, kindColors, space } from '../theme';

interface Props {
  readonly api: DevicesApi;
  readonly device: DeviceView;
  readonly onBack: () => void;
}

export function DeviceScreen({ api, device, onBack }: Props) {
  const send = (build: () => readonly Command[]) => void api.send(device.id, build);
  const accent = kindColors[device.kind];
  const offline = device.status !== 'open';

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Text style={styles.backText}>← {FAMILY_LABELS[catalogEntry(device.kind).family].title} devices</Text>
      </Pressable>
      <View style={styles.header}>
        <Text style={[styles.kind, { color: accent.strong }]}>{DEVICE_LABELS[device.kind]}</Text>
        <Text style={styles.title}>{device.name}</Text>
        {offline ? <Badge label={device.status === 'connecting' ? 'Connecting… controls paused' : 'Offline, retrying. Controls paused'} color={colors.warn} /> : null}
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

      <InfoPanel
        device={device}
        send={send}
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

const styles = StyleSheet.create({
  page: { padding: space.lg, gap: space.lg, maxWidth: 720, width: '100%', alignSelf: 'center' },
  back: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  backText: { fontFamily: fonts.mono, fontSize: 14, color: colors.ink },
  header: { gap: space.xs },
  kind: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1.6, textTransform: 'uppercase', fontWeight: '700' },
  title: { fontFamily: fonts.body, fontSize: 28, fontWeight: '700', color: colors.ink },
  locked: { opacity: 0.45 },
});
