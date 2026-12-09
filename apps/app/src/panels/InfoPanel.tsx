import { StyleSheet, Text, View } from 'react-native';
import { catalogEntry, commonCommands, type Command, type DeviceState, type DeviceView } from '@panda-hub/core';
import { Button, Card, SectionLabel } from '../components/ui';
import { colors, fonts, kindColors, space } from '../theme';

interface Props {
  readonly device: DeviceView;
  readonly send: (build: () => readonly Command[]) => void;
  readonly onRemove: () => void;
}

function Line({ label, value }: { label: string; value: string | null }) {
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
  touch: "Panda Touch is a printer screen with its own controls. Panda Hub checks it's online; open its address in a browser for its own web page.",
  sensepro: 'Panda Sense Pro only reports readings. Panda Hub reads them through the bridge, because phones and browsers can’t speak MQTT.',
  u1: 'Panda Hub reads the U1 through Moonraker so you can see it next to its Pop accessories. It never sends the printer commands.',
};

/** Printer binding, network details and housekeeping, shared by every device type. */
export function InfoPanel({ device, send, onRemove }: Props) {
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

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 2 },
  label: { fontFamily: fonts.body, color: colors.inkSoft, fontSize: 14 },
  value: { fontFamily: fonts.mono, color: colors.ink, fontSize: 14, flexShrink: 1, textAlign: 'right' },
  note: { fontFamily: fonts.body, color: colors.ink, fontSize: 14, lineHeight: 20 },
});
