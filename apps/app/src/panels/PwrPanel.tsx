import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { pwrCommands, type Command, type PwrState } from '@panda-hub/core';
import { Button, Card, Reading, Row, SectionLabel, Stepper, formatDuration } from '../components/ui';
import { confirmAction } from '../components/confirm';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly state: PwrState;
  readonly send: (build: () => readonly Command[]) => void;
}

function fixed(value: number | null, digits: number): string {
  return value === null ? '--' : value.toFixed(digits);
}

const COUNTDOWN_LABELS = {
  stopped: 'Off',
  running: 'Counting down',
  paused: 'Paused',
  'paused-by-touch': 'Paused by Panda Touch',
  unknown: '--',
} as const;

export function PwrPanel({ state, send }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const color = colors.power;
  const [minutes, setMinutes] = useState(30);
  const { countdown } = state;
  const timerActive = countdown.state === 'running' || countdown.state === 'paused' || countdown.state === 'paused-by-touch';

  return (
    <View style={styles.stack}>
      <Card accent={color}>
        <Row gap={space.xl}>
          <Reading label="Power draw" value={fixed(state.watts, 1)} unit="W" big color={color} />
          <Reading label="Used" value={fixed(state.energyKwh, 2)} unit="kWh" />
        </Row>
        <Row gap={space.xl}>
          <Reading label="Voltage" value={fixed(state.volts, 1)} unit="V" />
          <Reading label="Current" value={fixed(state.amps, 2)} unit="A" />
        </Row>
        <Button
          label={state.powerOn === null ? 'Power state unknown' : state.powerOn ? 'Switch printer power off' : 'Switch printer power on'}
          tone={state.powerOn ? 'plain' : 'primary'}
          color={color}
          disabled={state.powerOn === null}
          onPress={() =>
            state.powerOn
              ? confirmAction('Switch power off?', 'Anything plugged into the Panda PWR loses power now, mid-print included.', 'Switch off', () =>
                  send(() => pwrCommands.power(false)),
                )
              : send(() => pwrCommands.power(true))
          }
        />
        <Text style={styles.help}>This cuts power to whatever is plugged in, mid-print included.</Text>
      </Card>

      <Card>
        <SectionLabel>USB port</SectionLabel>
        <Button
          label={state.usbOn === null ? 'USB state unknown' : state.usbOn ? 'Turn USB port off' : 'Turn USB port on'}
          disabled={state.usbOn === null}
          onPress={() => send(() => pwrCommands.usb(!state.usbOn))}
        />
      </Card>

      <Card>
        <SectionLabel>Shutdown timer</SectionLabel>
        <Row gap={space.xl}>
          <Reading label="Timer" value={COUNTDOWN_LABELS[countdown.state]} />
          {timerActive ? <Reading label="Time left" value={formatDuration(countdown.seconds)} /> : null}
        </Row>
        {timerActive ? (
          <View style={styles.buttons}>
            {countdown.state === 'running' ? (
              <Button label="Pause" onPress={() => send(() => pwrCommands.pauseCountdown())} />
            ) : (
              <Button label="Resume" onPress={() => send(() => pwrCommands.resumeCountdown())} />
            )}
            <Button label="Cancel timer" onPress={() => send(() => pwrCommands.stopCountdown())} />
          </View>
        ) : (
          <>
            <Stepper label="Switch off after" value={minutes} unit="min" min={1} max={1440} step={15} onChange={setMinutes} />
            <Button label="Start timer" tone="primary" color={color} onPress={() => send(() => pwrCommands.startCountdown(minutes * 60))} />
          </>
        )}
      </Card>

      <Card>
        <SectionLabel>Energy meter</SectionLabel>
        <Button
          label="Reset energy used to zero"
          onPress={() => confirmAction('Reset energy meter?', 'The energy used so far is cleared and can’t be recovered.', 'Reset', () => send(() => pwrCommands.resetEnergy()))}
        />
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  stack: { gap: space.lg },
  buttons: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
});
