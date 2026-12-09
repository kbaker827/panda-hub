import { StyleSheet, Text, View } from 'react-native';
import { commonCommands, type Command, type DeviceView } from '@panda-hub/core';
import { Button, Card, SectionLabel } from '../components/ui';
import { colors, fonts, space } from '../theme';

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

/** Printer binding, network details and housekeeping, shared by every device type. */
export function InfoPanel({ device, send, onRemove }: Props) {
  const { printer, network, firmware } = device.state;
  return (
    <View style={styles.stack}>
      {device.kind === 'knomi' ? (
        <Card accent={colors.display}>
          <Text style={styles.note}>
            Panda Knomi only shows what the printer is doing. Its firmware has no published controls, so Panda Hub shows its details but
            doesn't change anything on it.
          </Text>
        </Card>
      ) : null}
      <Card>
        <SectionLabel>Printer</SectionLabel>
        <Line label="Name" value={printer?.name ?? null} />
        <Line label="Serial" value={printer?.serial ?? null} />
        <Line label="Address" value={printer?.ip ?? null} />
        <Line label="State" value={printer?.state ?? null} />
      </Card>
      <Card>
        <SectionLabel>Device</SectionLabel>
        <Line label="Address" value={device.host} />
        <Line label="Hostname" value={network.hostname} />
        <Line label="Wi-Fi" value={network.wifiState} />
        <Line label="Firmware" value={firmware} />
        <Line label="Setup hotspot" value={network.accessPointOn === null ? null : network.accessPointOn ? 'On' : 'Off'} />
        {network.accessPointOn ? (
          <Button label="Turn setup hotspot off" onPress={() => send(() => commonCommands.setAccessPoint(false))} />
        ) : null}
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
