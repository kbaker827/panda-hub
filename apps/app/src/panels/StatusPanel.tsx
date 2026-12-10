import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LightEffect, statusCommands, type Command, type StatusState } from '@panda-hub/core';
import { Button, Card, Reading, Row, SectionLabel, Segmented, Stepper } from '../components/ui';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly state: StatusState;
  readonly send: (build: () => readonly Command[]) => void;
}

const EFFECTS = [
  { value: LightEffect.Music, label: 'Music' },
  { value: LightEffect.H2D, label: 'H2D' },
] as const;

export function StatusPanel({ state, send }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const color = colors.light;
  const [level, setLevel] = useState(state.idleBrightness ?? 60);

  useEffect(() => {
    if (state.idleBrightness !== null && state.idleBrightness > 0) setLevel(state.idleBrightness);
  }, [state.idleBrightness]);

  const on = (state.idleBrightness ?? 0) > 0;

  return (
    <View style={styles.stack}>
      <Card accent={color}>
        <Row gap={space.xl}>
          <Reading label="Idle light" value={state.idleBrightness === null ? '--' : String(state.idleBrightness)} unit="%" big color={color} />
          <View style={[styles.swatch, { opacity: 0.15 + ((state.idleBrightness ?? 0) / 100) * 0.85, backgroundColor: color }]} />
        </Row>
        <Button
          label={on ? 'Turn idle light off' : 'Turn idle light on'}
          tone={on ? 'plain' : 'primary'}
          color={color}
          onPress={() => send(() => statusCommands.setIdleLight(on ? 0 : Math.max(1, level)))}
        />
      </Card>

      <Card>
        <SectionLabel>Brightness</SectionLabel>
        <Stepper label="Idle light" value={level} unit="%" min={1} max={100} step={10} onChange={setLevel} />
        <Button label="Apply" tone="primary" onPress={() => send(() => statusCommands.setIdleLight(level))} />
      </Card>

      <Card>
        <SectionLabel>Light effect</SectionLabel>
        <Segmented options={EFFECTS} value={state.effect} color={color} onChange={(next) => send(() => statusCommands.setEffect(next))} />
        <Text style={styles.help}>The light bar follows the printer's progress on its own; these set how it looks.</Text>
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  stack: { gap: space.lg },
  swatch: { width: 64, height: 64, borderRadius: 32, borderWidth: 1.5, borderColor: colors.line, alignSelf: 'center' },
  help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
});
