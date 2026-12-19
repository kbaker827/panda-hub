import { StyleSheet, Text, View } from 'react-native';
import type { DragonBreathState } from '@panda-hub/core';
import { Badge, Card, Reading, Row, formatDuration, formatTemp } from '../components/ui';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

/** Read-only: DragonBreath's heater is controlled from its own web page. */
export function DragonBreathPanel({ state }: { state: DragonBreathState }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.stack}>
      {state.faulted ? (
        <Card accent={colors.danger}>
          <Text style={styles.fault}>
            The heater shut down after a fault{state.faultReason ? `: ${state.faultReason}` : ''}. Check it before clearing the fault on its web page.
          </Text>
        </Card>
      ) : null}
      <Card accent={colors.heat}>
        <Row gap={space.xl}>
          <Reading label="Chamber" value={formatTemp(state.chamberTemp)} unit="°C" big color={colors.heat} />
          <View style={styles.side}>
            <Reading label="Target" value={formatTemp(state.targetTemp)} unit="°C" />
            <Reading label="Heater" value={formatTemp(state.heaterTemp)} unit="°C" />
          </View>
        </Row>
        <Row gap={space.xl}>
          <Reading label="Mode" value={state.mode ?? '--'} />
          <Reading label="Fan" value={state.fanPercent === null ? '--' : String(Math.round(state.fanPercent))} unit="%" />
        </Row>
        {state.heating ? <Badge label="Heating" color={colors.heat} /> : null}
        {state.drying.running ? <Badge label={`Drying · ${formatDuration(state.drying.remainingSeconds)} left`} color={colors.heat} /> : null}
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    stack: { gap: space.lg },
    side: { gap: space.sm },
    fault: { fontFamily: fonts.body, fontSize: 14, color: colors.ink, lineHeight: 20 },
  });
