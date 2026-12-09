import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CATALOG, DEVICE_LABELS, FAMILY_LABELS, catalogEntry, type DeviceFamily, type DeviceView } from '@panda-hub/core';
import { Badge, Button, Card, SectionLabel, formatTemp } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import { BridgeSettingsCard } from './BridgeSettingsCard';
import { colors, familyColors, fonts, kindColors, outline, raised, space } from '../theme';

interface Props {
  readonly api: DevicesApi;
  readonly onOpen: (id: string) => void;
}

function headline(device: DeviceView): string {
  const { state } = device;
  switch (state.kind) {
    case 'breath':
      return `${formatTemp(state.chamberTemp)}°C`;
    case 'status':
      return state.idleBrightness === null ? '--' : `${state.idleBrightness}%`;
    case 'popstatus':
      return state.lightOn === null ? '--' : state.lightOn ? 'On' : 'Off';
    case 'pwr':
      return state.watts === null ? '--' : `${state.watts.toFixed(0)} W`;
    case 'sensepro':
      return state.aqi === null ? '--' : `AQI ${state.aqi}`;
    case 'u1':
      return state.progress === null ? (state.printState ?? '--') : `${Math.round(state.progress * 100)}%`;
    case 'touch':
      return device.status === 'open' ? 'Online' : '--';
    default:
      return state.printer?.state ?? 'Watching';
  }
}

const FAMILIES: readonly DeviceFamily[] = ['panda', 'pop'];

/** Products that have no network connection, so they never show up here. */
const OFFLINE_PRODUCTS: Readonly<Record<DeviceFamily, string>> = {
  panda: 'Not on the network, so not shown: Panda Lux (wired to the printer) and Panda Sense (reports through Panda Touch).',
  pop: 'PopCap is an enclosure; no network features are documented for it.',
};

function FamilySection({ family, devices, onOpen }: { family: DeviceFamily; devices: readonly DeviceView[]; onOpen: (id: string) => void }) {
  const accent = familyColors[family];
  const labels = FAMILY_LABELS[family];
  const products = CATALOG.filter((entry) => entry.family === family);
  return (
    <View style={styles.section} accessibilityRole="summary" accessibilityLabel={`${labels.title} devices`}>
      <View style={[styles.sectionHead, { borderBottomColor: accent.strong }]}>
        <Text style={[styles.sectionTitle, { color: accent.strong }]}>{labels.title}</Text>
        <Text style={styles.sectionSubtitle}>{labels.subtitle}</Text>
        <Text style={styles.sectionCount}>{devices.length === 1 ? '1 device' : `${devices.length} devices`}</Text>
      </View>
      {devices.length > 0 ? (
        <View style={styles.grid}>
          {devices.map((device) => (
            <DeviceTile key={device.id} device={device} onPress={() => onOpen(device.id)} />
          ))}
        </View>
      ) : (
        <Text style={styles.empty}>No {labels.title} devices yet.</Text>
      )}
      <View style={styles.chips}>
        {products.map((entry) => {
          const count = devices.filter((device) => device.kind === entry.kind).length;
          const color = kindColors[entry.kind].strong;
          return (
            <View
              key={entry.kind}
              style={[styles.chip, { borderColor: count > 0 ? color : colors.rule }]}
              accessibilityLabel={`${entry.label}: ${count > 0 ? `${count} found` : 'none found'}`}
            >
              <Text style={[styles.chipText, { color: count > 0 ? color : colors.inkSoft }]}>
                {entry.label}
                {count > 0 ? ` ×${count}` : ''}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.footnote}>{OFFLINE_PRODUCTS[family]}</Text>
    </View>
  );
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
        <Text style={styles.subtitle}>Every BIQU Panda and Pop accessory on your network, in one place.</Text>
      </View>

      {api.loading ? <ActivityIndicator color={colors.ink} /> : null}

      {FAMILIES.map((family) => (
        <FamilySection
          key={family}
          family={family}
          devices={api.devices.filter((device) => catalogEntry(device.kind).family === family)}
          onOpen={onOpen}
        />
      ))}

      <Card>
        <SectionLabel>Find devices</SectionLabel>
        <Button label={api.scanning ? 'Searching your network…' : 'Search my network'} tone="primary" onPress={api.scan} disabled={api.scanning} />
        {api.scanning ? <Text style={styles.hint}>This checks every address on your Wi-Fi and can take up to a minute.</Text> : null}
        <Text style={styles.hint}>A Snapmaker U1 is found through Moonraker on port 7125. A Panda Sense Pro needs the bridge (port 1883).</Text>
        <SectionLabel>Or add by address</SectionLabel>
        <View style={styles.addRow}>
          <TextInput
            value={host}
            onChangeText={setHost}
            onSubmitEditing={add}
            placeholder="192.168.1.40, PandaBreath.local or u1-ip:7125"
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
  empty: { fontFamily: fonts.body, fontSize: 15, color: colors.inkSoft, lineHeight: 21 },
  section: { gap: space.md },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: space.md, borderBottomWidth: 3, paddingBottom: space.xs },
  sectionTitle: { fontFamily: fonts.mono, fontSize: 28, fontWeight: '700', letterSpacing: -1 },
  sectionSubtitle: { fontFamily: fonts.body, fontSize: 15, color: colors.inkSoft, flexGrow: 1 },
  sectionCount: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', color: colors.inkSoft },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip: { borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  chipText: { fontFamily: fonts.mono, fontSize: 12 },
  footnote: { fontFamily: fonts.body, fontSize: 12, color: colors.inkSoft, lineHeight: 17 },
  hint: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
  addRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  input: { ...outline, flex: 1, minHeight: 44, paddingHorizontal: space.md, fontFamily: fonts.mono, fontSize: 15, color: colors.ink, backgroundColor: colors.paper },
});
