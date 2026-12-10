import { StyleSheet, View } from 'react-native';
import type { SenseProState } from '@panda-hub/core';
import { Card, Reading, Row, SectionLabel, formatTemp } from '../components/ui';
import { space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

function show(value: number | null, digits = 0): string {
  return value === null ? '--' : value.toFixed(digits);
}

/** Read-only: the Sense Pro publishes readings and takes no commands. */
export function SenseProPanel({ state }: { state: SenseProState }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const color = colors.air;
  return (
    <View style={styles.stack}>
      <Card accent={color}>
        <Row gap={space.xl}>
          <Reading label="Air quality index" value={show(state.aqi)} big color={color} />
          <Reading label="CO₂" value={show(state.co2)} unit="ppm" />
        </Row>
        <Row gap={space.xl}>
          <Reading label="Temperature" value={formatTemp(state.temperature)} unit="°C" />
          <Reading label="Humidity" value={show(state.humidity)} unit="%" />
        </Row>
      </Card>
      <Card>
        <SectionLabel>Particles and fumes</SectionLabel>
        <Row gap={space.xl}>
          <Reading label="PM2.5" value={show(state.pm25)} unit="µg/m³" />
          <Reading label="PM10" value={show(state.pm10)} unit="µg/m³" />
        </Row>
        <Row gap={space.xl}>
          <Reading label="VOCs" value={show(state.etvoc, 2)} unit="mg/m³" />
          <Reading label="Formaldehyde" value={show(state.formaldehyde, 3)} unit="mg/m³" />
        </Row>
      </Card>
    </View>
  );
}

const createStyles = (_theme: Theme) => StyleSheet.create({ stack: { gap: space.lg } });
