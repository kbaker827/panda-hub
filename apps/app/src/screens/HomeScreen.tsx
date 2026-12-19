import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { CATALOG, FAMILY_LABELS, catalogEntry, familyAmong, type DeviceFamily, type DeviceView } from '@panda-hub/core';
import { Button, Card, Disclosure, SectionLabel, formatTemp } from '../components/ui';
import type { DevicesApi } from '../data/useDevices';
import type { DeviceSource } from '../data/source';
import { BridgeSettingsCard } from './BridgeSettingsCard';
import { AppearanceCard, MenuButton, ThemeToggle } from '../components/AppearanceControls';
import { AboutCard, UpdateBanner, useUpdateCheck } from '../components/UpdateControls';
import { useFirmware } from '../components/FirmwareCard';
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
      return state.printer?.state ?? (device.status === 'open' ? 'Online' : '--');
  }
}

const FAMILIES: readonly DeviceFamily[] = ['pop', 'panda'];

/** Products that have no network connection, so a search never finds them. */
const OFFLINE_PRODUCTS = 'Panda Lux, Panda Sense and PopCap have no network connection of their own, so a search can’t find them.';

/** "standby" reads better as "Standby" next to names and numbers. */
function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function FamilySection({ source, family, devices: all, onOpen }: { source: DeviceSource; family: DeviceFamily; devices: readonly DeviceView[]; onOpen: (id: string) => void }) {
  const styles = useThemedStyles(createStyles);
  const owned = all.map((device) => device.kind);
  const devices = all.filter((device) => familyAmong(device.kind, owned) === family);
  if (devices.length === 0) return null;
  const labels = FAMILY_LABELS[family];
  return (
    <View style={styles.section} accessibilityRole="summary" accessibilityLabel={`${labels.title} devices`}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{labels.title}</Text>
        <Text style={styles.sectionSubtitle}>{labels.subtitle}</Text>
      </View>
      <View style={styles.grid}>
        {devices.map((device) => (
          <DeviceTile
            key={device.id}
            source={source}
            device={device}
            // Two devices with one name are told apart by address.
            showHost={all.filter((other) => other.name === device.name).length > 1}
            onPress={() => onOpen(device.id)}
          />
        ))}
      </View>
    </View>
  );
}

function statusLabel(device: DeviceView, colors: Theme['colors']): { label: string; color: string } {
  if (device.status === 'open') return { label: 'Live', color: colors.ok };
  if (device.status === 'connecting') return { label: 'Connecting', color: colors.warn };
  return { label: 'Offline', color: colors.danger };
}

/** One device: what it is on the left, what it says right now on the right. */
function DeviceTile({ source, device, showHost, onPress }: { source: DeviceSource; device: DeviceView; showHost: boolean; onPress: () => void }) {
  const { colors, kindColors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const status = statusLabel(device, colors);
  const live = device.status === 'open';
  const { status: firmware, busy: updating } = useFirmware(source, device);
  const firmwareNote = updating ? 'Updating firmware…' : live && firmware?.available ? 'Firmware update available' : null;
  // Two columns on wide screens; a device on its own in a row keeps its column's width.
  const wide = useWindowDimensions().width >= 760;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${device.name}, ${status.label}${firmwareNote ? `, ${firmwareNote}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, wide ? styles.tileWide : null, pressed ? styles.tilePressed : null]}
    >
      <View style={styles.tileText}>
        <View style={styles.tileNameRow}>
          <View style={[styles.statusDot, { backgroundColor: status.color }]} />
          <Text style={styles.tileName} numberOfLines={2}>
            {device.name}
          </Text>
        </View>
        <Text style={styles.tileDetail} numberOfLines={2}>
          {live ? (showHost ? device.host : catalogEntry(device.kind).summary) : status.label}
        </Text>
        {firmwareNote ? <Text style={styles.tileFirmware}>{firmwareNote}</Text> : null}
      </View>
      <Text style={[styles.tileHeadline, { color: live ? kindColors[device.kind].strong : colors.inkSoft }]} numberOfLines={1}>
        {capitalised(headline(device))}
      </Text>
    </Pressable>
  );
}

/** "3 devices, all online" under the title. */
function summary(devices: readonly DeviceView[]): string {
  if (devices.length === 0) return 'No devices yet';
  const count = devices.length === 1 ? '1 device' : `${devices.length} devices`;
  const online = devices.filter((device) => device.status === 'open').length;
  if (online === devices.length) return devices.length === 1 ? `${count}, online` : `${count}, all online`;
  return `${count}, ${online} online`;
}

export function HomeScreen({ api, notifications, onOpen }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [host, setHost] = useState('');
  const [adding, setAdding] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // With no devices the bridge may be what's wrong, so its settings stay in view; otherwise they're in the menu.
  const showBridge = api.source.kind === 'bridge' && api.devices.length === 0;
  const showAdd = addOpen || (!api.loading && api.devices.length === 0);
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
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
            Panda Hub
          </Text>
          {api.loading ? null : <Text style={styles.subtitle}>{summary(api.devices)}</Text>}
        </View>
        <ThemeToggle />
        <MenuButton open={menuOpen} onPress={() => setMenuOpen((open) => !open)} />
      </View>

      {menuOpen ? (
        <View style={styles.menu} accessibilityLabel="Menu">
          <AppearanceCard />
          <AlertSettingsCard source={api.source} notifications={notifications} />
          {api.source.kind === 'bridge' && !showBridge ? <BridgeSettingsCard /> : null}
          <AboutCard update={update} />
        </View>
      ) : null}

      <UpdateBanner update={update} />

      {api.loading ? <ActivityIndicator color={colors.ink} /> : null}

      <AlertsCard source={api.source} />

      {FAMILIES.map((family) => (
        <FamilySection
          key={family}
          source={api.source}
          family={family}
          devices={api.devices}
          onOpen={onOpen}
        />
      ))}

      {showAdd ? (
        <Card>
          <SectionLabel>Add devices</SectionLabel>
          <Button label={api.scanning ? 'Searching your network…' : 'Search my network'} tone="primary" onPress={api.scan} disabled={api.scanning} />
          {api.scanning ? <Text style={styles.hint}>This checks every address on your Wi-Fi and can take up to a minute.</Text> : null}
          <View style={styles.addRow}>
            <TextInput
              value={host}
              onChangeText={setHost}
              onSubmitEditing={add}
              placeholder="Or type an address"
              placeholderTextColor={colors.inkSoft}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={Platform.OS === 'ios' ? 'url' : 'default'}
              accessibilityLabel="Device address"
              style={styles.input}
            />
            <Button label={adding ? 'Adding…' : 'Add'} onPress={add} disabled={adding || !host.trim()} />
          </View>
          <Disclosure label="What can it find?">
            <View style={styles.products}>
              {CATALOG.map((entry) => (
                <View key={entry.kind} style={styles.product}>
                  <Text style={styles.productName}>{entry.label}</Text>
                  <Text style={styles.hint}>{entry.summary}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.hint}>
              {OFFLINE_PRODUCTS} A Panda Sense Pro needs the Panda Hub bridge. Addresses look like 192.168.1.40, PandaBreath.local or, for a U1,
              192.168.1.50:7125.
            </Text>
          </Disclosure>
          {api.devices.length > 0 ? <Button label="Done" onPress={() => setAddOpen(false)} /> : null}
        </Card>
      ) : api.loading ? null : (
        <Button label="+  Add devices" onPress={() => setAddOpen(true)} />
      )}

      {showBridge ? <BridgeSettingsCard /> : null}
    </ScrollView>
  );
}

const createStyles = ({ colors, outline }: Theme) => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: space.xl * 2, gap: space.xl, maxWidth: 960, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm },
  brand: { flex: 1, gap: 2 },
  menu: { gap: space.lg },
  title: { fontFamily: fonts.body, fontSize: 32, fontWeight: '700', letterSpacing: -0.6, color: colors.ink },
  subtitle: { fontFamily: fonts.body, fontSize: 15, color: colors.inkSoft },
  section: { gap: space.md },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm },
  sectionTitle: { fontFamily: fonts.body, fontSize: 20, fontWeight: '700', color: colors.ink },
  sectionSubtitle: { fontFamily: fonts.body, fontSize: 14, color: colors.inkSoft },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: {
    ...outline,
    borderColor: colors.rule,
    borderRadius: 16,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    minHeight: 92,
    flexGrow: 1,
    flexBasis: 320,
  },
  tileWide: { maxWidth: '49.3%' },
  tilePressed: { opacity: 0.6 },
  tileText: { flex: 1, gap: space.xs },
  tileNameRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  tileName: { flexShrink: 1, fontFamily: fonts.body, fontSize: 17, fontWeight: '600', color: colors.ink },
  tileDetail: { fontFamily: fonts.body, fontSize: 14, color: colors.inkSoft, lineHeight: 19 },
  tileFirmware: { fontFamily: fonts.body, fontSize: 14, fontWeight: '600', color: colors.ok },
  tileHeadline: { fontFamily: fonts.body, fontSize: 24, fontWeight: '600', letterSpacing: -0.4, fontVariant: ['tabular-nums'] },
  hint: { fontFamily: fonts.body, fontSize: 14, color: colors.inkSoft, lineHeight: 20 },
  products: { gap: space.md },
  product: { gap: 2 },
  productName: { fontFamily: fonts.body, fontSize: 15, fontWeight: '600', color: colors.ink },
  addRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  input: { ...outline, flex: 1, minHeight: 44, paddingHorizontal: space.md, fontFamily: fonts.body, fontSize: 16, color: colors.ink, backgroundColor: colors.paper },
});
