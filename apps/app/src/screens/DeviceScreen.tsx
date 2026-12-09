import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DEVICE_LABELS, type Command, type DeviceView } from '@panda-hub/core';
import { Badge } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import { BreathPanel } from '../panels/BreathPanel';
import { InfoPanel } from '../panels/InfoPanel';
import { StatusPanel } from '../panels/StatusPanel';
import { colors, fonts, kindColors, space } from '../theme';

interface Props {
  readonly api: DevicesApi;
  readonly device: DeviceView;
  readonly onBack: () => void;
}

function confirm(message: string, onYes: () => void): void {
  if (Platform.OS === 'web') {
    if (window.confirm(message)) onYes();
    return;
  }
  Alert.alert('Forget device', message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Forget', style: 'destructive', onPress: onYes },
  ]);
}

export function DeviceScreen({ api, device, onBack }: Props) {
  const send = (build: () => readonly Command[]) => void api.send(device.id, build);
  const accent = kindColors[device.kind];
  const offline = device.status !== 'open';

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Text style={styles.backText}>← All devices</Text>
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
      </View>

      <InfoPanel
        device={device}
        send={send}
        onRemove={() =>
          confirm(`Forget ${device.name}? You can add it again later.`, () => {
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
