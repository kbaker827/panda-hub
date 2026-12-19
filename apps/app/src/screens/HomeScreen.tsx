import { useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { CATALOG, DEVICE_LABELS, FAMILY_LABELS, catalogEntry, type DeviceFamily, type DeviceView } from '@panda-hub/core';
import { Badge, Button, Card, SectionLabel, formatTemp } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import { BridgeSettingsCard } from './BridgeSettingsCard';
import { AppearanceCard, MenuButton, ThemeToggle } from '../components/AppearanceControls';
import { AboutCard, UpdateBanner, useUpdateCheck } from '../components/UpdateControls';
import { AlertsCard } from '../components/AlertsCard';
import { AlertSettingsCard } from '../components/AlertSettingsCard';
import type { AlertNotifications } from '../notifications/useAlertNotifications';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly api: DevicesApi;
  readonly notifications: AlertNotifications;
  readonly onOpen: (id: string) => void;
}

function headline(device: DeviceView): string {
  const { state } = device;
  switch (state.kind) {
    case 'breath':
    case 'dragonbreath':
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
      // Progress only means something during a print; otherwise show what the printer is doing.
      if (state.progress !== null && (state.printState === 'printing' || state.printState === 'paused')) {
        return `${Math.round(state.progress * 100)}%`;
      }
      return state.printState ?? '--';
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
  const { colors, familyColors, kindColors, raised } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const compact = width < COMPACT_BELOW;
  // Two equal columns: the page's side padding plus one gap between the tiles.
  const tileWidth = compact ? Math.floor((width - space.lg * 3) / 2) : undefined;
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
            <DeviceTile key={device.id} device={device} width={tileWidth} onPress={() => onOpen(device.id)} />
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

function statusLabel(device: DeviceView, colors: Theme['colors']): { label: string; color: string } {
  if (device.status === 'open') return { label: 'Live', color: colors.ok };
  if (device.status === 'connecting') return { label: 'Connecting', color: colors.warn };
  return { label: 'Offline', color: colors.danger };
}

/** Phones get two compact tiles per row; wider screens get the full tiles. */
const COMPACT_BELOW = 560;

function DeviceTile({ device, onPress, width }: { device: DeviceView; onPress: () => void; width: number | undefined }) {
  const { colors, familyColors, kindColors, raised } = useTheme();
  const styles = useThemedStyles(createStyles);
  const compact = width !== undefined;
  const accent = kindColors[device.kind];
  const status = statusLabel(device, colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${device.name}, ${status.label}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, compact ? [styles.tileCompact, { width }] : null, raised, pressed ? styles.tilePressed : null]}
    >
      <View style={[styles.tileBand, compact ? styles.tileBandCompact : null, { backgroundColor: accent.soft }]}>
        <Text style={[styles.tileKind, { color: accent.strong }]} numberOfLines={1}>
          {DEVICE_LABELS[device.kind]}
        </Text>
        {compact ? <View style={[styles.statusDot, { backgroundColor: status.color }]} /> : <Badge label={status.label} color={status.color} />}
      </View>
      <View style={[styles.tileBody, compact ? styles.tileBodyCompact : null]}>
        <Text style={[styles.tileHeadline, compact ? styles.tileHeadlineCompact : null, { color: accent.strong }]} numberOfLines={1} adjustsFontSizeToFit>
          {headline(device)}
        </Text>
        <Text style={[styles.tileName, compact ? styles.tileNameCompact : null]} numberOfLines={compact ? 2 : 1}>
          {device.name}
        </Text>
        <Text style={styles.tileHost} numberOfLines={1}>
          {device.host}
        </Text>
      </View>
    </Pressable>
  );
}

export function HomeScreen({ api, notifications, onOpen }: Props) {
  const { colors, familyColors, kindColors, raised } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [host, setHost] = useState('');
  const [adding, setAdding] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // On a phone the title shrinks so it stays on one line next to the two header buttons.
  const narrow = useWindowDimensions().width < 480;
  const update = useUpdateCheck(api.source);

  const add = async () => {
    // Enter and the Add button can both fire; one add at a time.
    if (!host.trim() || adding) return;
    setAdding(true);
    if (await api.add(host.trim())) setHost('');
    setAdding(false);
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.header}>
        <View style={styles.brand}>
          <Image source={require('../../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors accessible={false} />
          <Text style={[styles.title, narrow ? styles.titleNarrow : null]} numberOfLines={1} accessibilityRole="header">
            Panda Hub
          </Text>
          <View style={styles.toggle}>
            <ThemeToggle />
            <MenuButton open={menuOpen} onPress={() => setMenuOpen((open) => !open)} />
          </View>
        </View>
        <Text style={styles.subtitle}>Every BIQU Panda and Pop accessory on your network, in one place.</Text>
      </View>

      {menuOpen ? (
        <View style={styles.menu} accessibilityLabel="Menu">
          <AppearanceCard />
          <AlertSettingsCard source={api.source} notifications={notifications} />
          <AboutCard update={update} />
        </View>
      ) : null}

      <UpdateBanner update={update} />

      {api.loading ? <ActivityIndicator color={colors.ink} /> : null}

      <AlertsCard source={api.source} />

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

const createStyles = ({ colors, outline }: Theme) => StyleSheet.create({
  page: { padding: space.lg, gap: space.lg, maxWidth: 960, width: '100%', alignSelf: 'center' },
  header: { paddingTop: space.lg, paddingBottom: space.sm, gap: space.xs },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  toggle: { marginLeft: 'auto', flexDirection: 'row', gap: space.sm },
  menu: { gap: space.lg },
  logo: { width: 40, height: 40, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line },
  title: { fontFamily: fonts.mono, fontSize: 40, fontWeight: '700', letterSpacing: -1.5, color: colors.ink, flexShrink: 1 },
  titleNarrow: { fontSize: 24, letterSpacing: -0.8 },
  subtitle: { fontFamily: fonts.body, fontSize: 16, color: colors.inkSoft },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  tile: { ...outline, backgroundColor: colors.card, flexGrow: 1, flexBasis: 260, overflow: 'hidden' },
  tileCompact: { flexGrow: 0, flexBasis: 'auto' },
  tileBandCompact: { paddingHorizontal: space.md, gap: space.xs },
  tileBodyCompact: { padding: space.md },
  tileHeadlineCompact: { fontSize: 26, letterSpacing: -0.5 },
  tileNameCompact: { fontSize: 14 },
  statusDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, borderColor: colors.line },
  tilePressed: { transform: [{ translateX: 2 }, { translateY: 2 }] },
  tileBand: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm, borderBottomWidth: 1.5, borderBottomColor: colors.line },
  tileKind: { flexShrink: 1, fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', fontWeight: '700' },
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
