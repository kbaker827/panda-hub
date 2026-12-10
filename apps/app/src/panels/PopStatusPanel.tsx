import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LightEffect, popStatusCommands, type Command, type PopStatusState } from '@panda-hub/core';
import { Button, Card, Reading, Row, SectionLabel, Segmented, Stepper } from '../components/ui';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly state: PopStatusState;
  readonly send: (build: () => readonly Command[]) => void;
}

const EFFECTS = [
  { value: LightEffect.Music, label: 'Music' },
  { value: LightEffect.H2D, label: 'Progress' },
] as const;

export function PopStatusPanel({ state, send }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const color = colors.pop;
  const [level, setLevel] = useState(state.brightness ?? 60);

  useEffect(() => {
    if (state.brightness !== null && state.brightness > 0) setLevel(state.brightness);
  }, [state.brightness]);

  return (
    <View style={styles.stack}>
      <Card accent={color}>
        <Row gap={space.xl}>
          <Reading label="Light bar" value={state.lightOn === null ? '--' : state.lightOn ? 'On' : 'Off'} big color={color} />
          <Reading label="Brightness" value={state.brightness === null ? '--' : String(state.brightness)} unit="%" />
        </Row>
        <Button
          label={state.lightOn === false ? 'Turn light bar on' : 'Turn light bar off'}
          tone={state.lightOn === false ? 'primary' : 'plain'}
          color={color}
          onPress={() => send(() => popStatusCommands.light(state.lightOn === false))}
        />
      </Card>

      <Card>
        <SectionLabel>Brightness</SectionLabel>
        <Stepper label="Light bar" value={level} unit="%" min={1} max={100} step={10} onChange={setLevel} />
        <Button label="Apply" tone="primary" onPress={() => send(() => popStatusCommands.setBrightness(level))} />
        <Text style={styles.help}>
          Brightness and effect use the Panda Status commands, since PopStatus runs the same firmware family. Not yet confirmed on a real
          PopStatus.
        </Text>
      </Card>

      <Card>
        <SectionLabel>Light effect</SectionLabel>
        <Segmented options={EFFECTS} value={state.effect} color={color} onChange={(next) => send(() => popStatusCommands.setEffect(next))} />
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  stack: { gap: space.lg },
  help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
});
