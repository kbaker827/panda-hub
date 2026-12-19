import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_LABEL_LENGTH, catalogEntry, commonCommands, type Command, type DeviceState, type DeviceView } from '@panda-hub/core';
import { Button, Card, SectionLabel } from '../components/ui';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly device: DeviceView;
  readonly send: (build: () => readonly Command[]) => void;
  readonly onRemove: () => void;
  /** Resolves true when the new name was saved. */
  readonly onRename: (name: string | null) => Promise<boolean>;
}

/** Let the user give a device their own name, e.g. "Garage heater". */
function NameCard({ device, onRename }: { device: DeviceView; onRename: Props['onRename'] }) {
  const { colors, kindColors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [text, setText] = useState(device.label ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(device.label ?? ''), [device.label]);
  const changed = text.trim() !== (device.label ?? '');
  const save = async (name: string | null) => {
    if (saving) return;
    setSaving(true);
    await onRename(name);
    setSaving(false);
  };
  return (
    <Card>
      <SectionLabel>Name</SectionLabel>
      <TextInput
        value={text}
        onChangeText={setText}
        onSubmitEditing={() => changed && void save(text)}
        placeholder={device.label ? device.name : `${device.name} (the device's own name)`}
        placeholderTextColor={colors.inkSoft}
        maxLength={MAX_LABEL_LENGTH}
        autoCorrect={false}
        accessibilityLabel="Device name"
        style={styles.input}
      />
      <View style={styles.buttons}>
        <Button label={saving ? 'Saving…' : 'Save name'} tone="primary" disabled={!changed || saving} onPress={() => void save(text)} />
        {device.label ? <Button label="Use the device's own name" disabled={saving} onPress={() => void save(null)} /> : null}
      </View>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: string | null }) {
  const { colors, kindColors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.line}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} selectable>
        {value ?? '--'}
      </Text>
    </View>
  );
}

/** Why Panda Hub shows this device but offers no controls for it. */
const READ_ONLY_NOTES: Partial<Record<DeviceState['kind'], string>> = {
  knomi: 'Panda Knomi only shows what the printer is doing. Its firmware has no published controls, so Panda Hub shows its details but changes nothing on it.',
  knomi3d: 'Panda Knomi 3D only shows what the printer is doing; BTT calls it monitor-only. Panda Hub shows its details but changes nothing on it.',
  popknomi: "PopKnomi shows the U1's progress. Its firmware is closed and has no published controls, so Panda Hub shows its details but changes nothing on it.",
  dragonbreath: 'This Panda Breath runs DragonBreath firmware. Panda Hub shows its readings; change its heater, fan and drying settings on the Web page tab.',
  touch: "Panda Touch is a printer screen with its own controls. Panda Hub checks it's online; its own web page is on the Web page tab.",
  sensepro: 'Panda Sense Pro only reports readings. Panda Hub reads them through the bridge, because phones and browsers can’t speak MQTT.',
  u1: 'Panda Hub reads the U1 through Moonraker so you can see it next to its Pop accessories. It never sends the printer commands.',
};

/** Printer binding, network details and housekeeping, shared by every device type. */
export function InfoPanel({ device, send, onRemove, onRename }: Props) {
  const { colors, kindColors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { state } = device;
  const entry = catalogEntry(device.kind);
  const note = READ_ONLY_NOTES[state.kind];
  const printer = 'printer' in state ? state.printer : null;
  const firmware = 'firmware' in state ? state.firmware : null;
  // Panda PWR reports only an address and hotspot name; the WebSocket devices report the full set.
  const wsNetwork = state.kind !== 'pwr' && 'network' in state ? state.network : null;
  const pwrHotspot = state.kind === 'pwr' ? state.network.accessPointSsid : null;

  return (
    <View style={styles.stack}>
      {note ? (
        <Card accent={kindColors[device.kind].strong}>
          <Text style={styles.note}>{note}</Text>
        </Card>
      ) : null}
      {entry.source === 'assumed' ? (
        <Card accent={colors.warn}>
          <Text style={styles.note}>
            {entry.label}'s protocol isn't published. Panda Hub assumes it matches its sibling devices, which hasn't been checked on real
            hardware yet.
          </Text>
        </Card>
      ) : null}
      <NameCard device={device} onRename={onRename} />
      {'printer' in state ? (
        <Card>
          <SectionLabel>Printer</SectionLabel>
          <Line label="Name" value={printer?.name ?? null} />
          <Line label="Serial" value={printer?.serial ?? null} />
          <Line label="Address" value={printer?.ip ?? null} />
          <Line label="State" value={printer?.state ?? null} />
        </Card>
      ) : null}
      <Card>
        <SectionLabel>Device</SectionLabel>
        <Line label="Product" value={`${entry.label} · ${entry.summary}`} />
        <Line label="Address" value={device.host} />
        {wsNetwork ? <Line label="Hostname" value={wsNetwork.hostname} /> : null}
        {wsNetwork ? <Line label="Wi-Fi" value={wsNetwork.wifiState} /> : null}
        {state.kind === 'pwr' ? <Line label="Setup hotspot" value={pwrHotspot} /> : null}
        {'firmware' in state ? <Line label="Firmware" value={firmware} /> : null}
        {wsNetwork ? (
          <Line label="Setup hotspot" value={wsNetwork.accessPointOn === null ? null : wsNetwork.accessPointOn ? 'On' : 'Off'} />
        ) : null}
        {wsNetwork?.accessPointOn ? (
          <Button label="Turn setup hotspot off" onPress={() => send(() => commonCommands.setAccessPoint(false))} />
        ) : null}
        {device.error && device.status !== 'open' ? <Line label="Last error" value={device.error} /> : null}
        <Button label="Forget this device" tone="danger" onPress={onRemove} />
      </Card>
    </View>
  );
}

const createStyles = ({ colors, outline }: Theme) => StyleSheet.create({
  stack: { gap: space.lg },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 4 },
  label: { fontFamily: fonts.body, color: colors.inkSoft, fontSize: 14 },
  value: { fontFamily: fonts.body, color: colors.ink, fontSize: 14, flexShrink: 1, textAlign: 'right' },
  input: { ...outline, minHeight: 44, paddingHorizontal: space.md, fontFamily: fonts.body, fontSize: 15, color: colors.ink, backgroundColor: colors.paper },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  note: { fontFamily: fonts.body, color: colors.ink, fontSize: 14, lineHeight: 20 },
});
