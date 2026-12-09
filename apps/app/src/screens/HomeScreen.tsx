import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { DEVICE_LABELS, type DeviceView } from '@panda-hub/core';
import { Badge, Button, Card, SectionLabel, formatTemp } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import { BridgeSettingsCard } from './BridgeSettingsCard';
import { colors, fonts, kindColors, outline, raised, space } from '../theme';

interface Props {
  readonly api: DevicesApi;
  readonly onOpen: (id: string) => void;
}

function headline(device: DeviceView): string {
  const { state } = device;
  if (state.kind === 'breath') return `${formatTemp(state.chamberTemp)}°C`;
  if (state.kind === 'status') return state.idleBrightness === null ? '--' : `${state.idleBrightness}%`;
  return state.printer?.state ?? 'Watching';
}

function statusLabel(device: DeviceView): { label: string; color: string } {
  if (device.status === 'open') return { label: 'Live', color: colors.ok };
  if (device.status === 'connecting') return { label: 'Connecting', color: colors.warn };
  return { label: 'Offline', color: colors.danger };
}

function DeviceTile({ device, onPress }: { device: DeviceView; onPress: () => void }) {
  const accent = kindColors[device.kind];
  const status = statusLabel(device);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${device.name}, ${status.label}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, raised, pressed ? styles.tilePressed : null]}
    >
      <View style={[styles.tileBand, { backgroundColor: accent.soft }]}>
        <Text style={[styles.tileKind, { color: accent.strong }]}>{DEVICE_LABELS[device.kind]}</Text>
        <Badge label={status.label} color={status.color} />
      </View>
      <View style={styles.tileBody}>
        <Text style={[styles.tileHeadline, { color: accent.strong }]}>{headline(device)}</Text>
        <Text style={styles.tileName} numberOfLines={1}>
          {device.name}
        </Text>
        <Text style={styles.tileHost}>{device.host}</Text>
      </View>
    </Pressable>
  );
}

export function HomeScreen({ api, onOpen }: Props) {
  const [host, setHost] = useState('');
  const [adding, setAdding] = useState(false);

  const add = async () => {
    if (!host.trim()) return;
    setAdding(true);
    if (await api.add(host.trim())) setHost('');
    setAdding(false);
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.header}>
        <Text style={styles.title}>Panda Hub</Text>
        <Text style={styles.subtitle}>Your Panda Breath, Status and Knomi in one place.</Text>
      </View>

      {api.loading ? <ActivityIndicator color={colors.ink} /> : null}

      <View style={styles.grid}>
        {api.devices.map((device) => (
          <DeviceTile key={device.id} device={device} onPress={() => onOpen(device.id)} />
        ))}
      </View>

      {!api.loading && api.devices.length === 0 ? (
        <Card>
          <Text style={styles.empty}>No devices yet. Search your network, or type a device's address below.</Text>
        </Card>
      ) : null}

      <Card>
        <SectionLabel>Find devices</SectionLabel>
        <Button label={api.scanning ? 'Searching your network…' : 'Search my network'} tone="primary" onPress={api.scan} disabled={api.scanning} />
        {api.scanning ? <Text style={styles.hint}>This checks every address on your Wi-Fi and can take up to a minute.</Text> : null}
        <SectionLabel>Or add by address</SectionLabel>
        <View style={styles.addRow}>
          <TextInput
            value={host}
            onChangeText={setHost}
            onSubmitEditing={add}
            placeholder="192.168.1.40 or PandaBreath.local"
            placeholderTextColor={colors.inkSoft}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType={Platform.OS === 'ios' ? 'url' : 'default'}
            accessibilityLabel="Device address"
            style={styles.input}
          />
          <Button label={adding ? 'Adding…' : 'Add'} onPress={add} disabled={adding || !host.trim()} />
        </View>
      </Card>

      {api.source.kind === 'bridge' ? <BridgeSettingsCard /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, gap: space.lg, maxWidth: 960, width: '100%', alignSelf: 'center' },
  header: { paddingTop: space.lg, paddingBottom: space.sm, gap: space.xs },
  title: { fontFamily: fonts.mono, fontSize: 40, fontWeight: '700', letterSpacing: -1.5, color: colors.ink },
  subtitle: { fontFamily: fonts.body, fontSize: 16, color: colors.inkSoft },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  tile: { ...outline, backgroundColor: colors.card, flexGrow: 1, flexBasis: 260, overflow: 'hidden' },
  tilePressed: { transform: [{ translateX: 2 }, { translateY: 2 }] },
  tileBand: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm, borderBottomWidth: 1.5, borderBottomColor: colors.ink },
  tileKind: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', fontWeight: '700' },
  tileBody: { padding: space.lg, gap: 2 },
  tileHeadline: { fontFamily: fonts.mono, fontSize: 40, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  tileName: { fontFamily: fonts.body, fontSize: 16, fontWeight: '600', color: colors.ink },
  tileHost: { fontFamily: fonts.mono, fontSize: 12, color: colors.inkSoft },
  empty: { fontFamily: fonts.body, fontSize: 15, color: colors.ink, lineHeight: 21 },
  hint: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
  addRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  input: { ...outline, flex: 1, minHeight: 44, paddingHorizontal: space.md, fontFamily: fonts.mono, fontSize: 15, color: colors.ink, backgroundColor: colors.paper },
});
