import { StyleSheet, Text, View } from 'react-native';
import { estimateRemainingSeconds, type U1State } from '@panda-hub/core';
import { Card, Reading, Row, SectionLabel, formatDuration, formatTemp } from '../components/ui';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

const STATE_LABELS: Readonly<Record<string, string>> = {
  standby: 'Idle',
  printing: 'Printing',
  paused: 'Paused',
  complete: 'Finished',
  cancelled: 'Cancelled',
  error: 'Error',
};

/** Read-only view of the printer the Pop accessories follow. */
export function U1Panel({ state }: { state: U1State }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const color = colors.pop;
  const percent = state.progress === null ? null : Math.round(state.progress * 100);
  const remaining = estimateRemainingSeconds(state);
  return (
    <View style={styles.stack}>
      <Card accent={color}>
        <Row gap={space.xl}>
          <Reading label="Progress" value={percent === null ? '--' : String(percent)} unit="%" big color={color} />
          <Reading label="State" value={state.printState ? STATE_LABELS[state.printState] ?? state.printState : '--'} />
        </Row>
        <View style={styles.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent ?? 0 }}>
          <View style={[styles.fill, { width: `${percent ?? 0}%`, backgroundColor: color }]} />
        </View>
        <Text style={styles.file} numberOfLines={1}>
          {state.filename ?? 'No file'}
        </Text>
        <Row gap={space.xl}>
          <Reading label="Layer" value={state.layer.current === null ? '--' : `${state.layer.current} / ${state.layer.total ?? '?'}`} />
          <Reading label="Printing for" value={formatDuration(state.printSeconds)} />
          {remaining !== null ? <Reading label="About left" value={formatDuration(remaining)} /> : null}
        </Row>
      </Card>
      <Card>
        <SectionLabel>Temperatures</SectionLabel>
        <Row gap={space.xl}>
          <Reading label="Bed" value={formatTemp(state.bed.temp)} unit="°C" />
          {state.nozzles.map((nozzle) => (
            <Reading key={nozzle.name} label={nozzle.name} value={formatTemp(nozzle.temp)} unit="°C" />
          ))}
        </Row>
        <Text style={styles.help}>
          Klipper: {state.klippy ?? '--'}
          {state.message ? ` · ${state.message}` : ''}
        </Text>
        {state.firmware ? <Text style={styles.help}>Firmware: {state.firmware}</Text> : null}
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  stack: { gap: space.lg },
  bar: { height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: colors.rule },
  fill: { height: '100%' },
  file: { fontFamily: fonts.mono, fontSize: 14, color: colors.ink },
  help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
});
