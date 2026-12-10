import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  BREATH_LIMITS,
  BreathMode,
  DryingPreset,
  breathCommands,
  type BreathState,
  type Command,
} from '@panda-hub/core';
import { Badge, Button, Card, Reading, Row, SectionLabel, Segmented, Stepper, formatDuration, formatTemp } from '../components/ui';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

interface Props {
  readonly state: BreathState;
  readonly send: (build: () => readonly Command[]) => void;
}

const MODES = [
  { value: BreathMode.Auto, label: 'Auto' },
  { value: BreathMode.AlwaysOn, label: 'Always on' },
  { value: BreathMode.FilamentDrying, label: 'Drying' },
] as const;

const PRESETS = [
  { value: DryingPreset.PLA, label: 'PLA' },
  { value: DryingPreset.PETG, label: 'PETG' },
  { value: DryingPreset.Custom, label: 'Custom' },
] as const;

/** Starting points only; the user can change both before starting. */
const PRESET_DEFAULTS: Readonly<Record<DryingPreset, { temp: number; hours: number }>> = {
  [DryingPreset.PLA]: { temp: 50, hours: 6 },
  [DryingPreset.PETG]: { temp: 60, hours: 6 },
  [DryingPreset.Custom]: { temp: 55, hours: 4 },
};

export function BreathPanel({ state, send }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const heat = colors.heat;
  const [target, setTarget] = useState(state.targetTemp ?? 40);
  const [bed, setBed] = useState(state.bedTrigger ?? 50);
  const [preset, setPreset] = useState<DryingPreset>(state.drying.preset ?? DryingPreset.PLA);
  const [dryTemp, setDryTemp] = useState(PRESET_DEFAULTS[preset].temp);
  const [dryHours, setDryHours] = useState(PRESET_DEFAULTS[preset].hours);

  // Follow the device's values as they arrive or change, so Apply never sends a stale default.
  useEffect(() => {
    if (state.targetTemp !== null) setTarget(state.targetTemp);
  }, [state.targetTemp]);
  useEffect(() => {
    if (state.bedTrigger !== null) setBed(state.bedTrigger);
  }, [state.bedTrigger]);
  // When the device reports another preset, show that preset's settings too, not the last one's.
  useEffect(() => {
    if (state.drying.preset === null) return;
    setPreset(state.drying.preset);
    setDryTemp(PRESET_DEFAULTS[state.drying.preset].temp);
    setDryHours(PRESET_DEFAULTS[state.drying.preset].hours);
  }, [state.drying.preset]);

  const choosePreset = (next: DryingPreset) => {
    setPreset(next);
    setDryTemp(PRESET_DEFAULTS[next].temp);
    setDryHours(PRESET_DEFAULTS[next].hours);
  };

  const mode = state.mode;
  const drying = state.drying.running === true;
  const sensorFault = state.heaterSensor === 'open' || state.heaterSensor === 'short';

  return (
    <View style={styles.stack}>
      <Card accent={heat}>
        <Row gap={space.xl}>
          <Reading label="Chamber" value={formatTemp(state.chamberTemp)} unit="°C" big color={heat} />
          <View style={styles.side}>
            <Reading label="Target" value={state.targetTemp === null ? '--' : String(state.targetTemp)} unit="°C" />
            <Reading label="Heater" value={formatTemp(state.heaterTemp)} unit="°C" />
          </View>
        </Row>
        <Row gap={space.sm}>
          <Badge label={state.on ? 'Running' : state.on === false ? 'Off' : 'Unknown'} color={state.on ? heat : colors.inkSoft} />
          {drying ? <Badge label={`Drying · ${formatDuration(state.drying.remainingSeconds)} left`} color={heat} /> : null}
          {sensorFault ? <Badge label={`Heater sensor ${state.heaterSensor}`} color={colors.danger} /> : null}
        </Row>
        <Button
          label={state.on ? 'Turn off' : 'Turn on'}
          tone={state.on ? 'plain' : 'primary'}
          color={heat}
          onPress={() => send(() => breathCommands.power(!state.on))}
        />
      </Card>

      <Card>
        <SectionLabel>Mode</SectionLabel>
        <Segmented options={MODES} value={mode} color={heat} onChange={(next) => send(() => breathCommands.setMode(next))} />
        {mode === BreathMode.Auto ? (
          <Text style={styles.help}>Heats the chamber when the printer bed passes the trigger temperature.</Text>
        ) : null}
        {mode === BreathMode.AlwaysOn ? <Text style={styles.help}>Holds the target while switched on. Use this with Klipper printers.</Text> : null}
      </Card>

      {mode === BreathMode.Auto || mode === BreathMode.AlwaysOn ? (
        <Card>
          <SectionLabel>Temperature</SectionLabel>
          <Stepper label="Chamber target" value={target} unit="°C" min={BREATH_LIMITS.targetTemp.min} max={BREATH_LIMITS.targetTemp.max} onChange={setTarget} />
          {mode === BreathMode.Auto ? (
            <Stepper label="Start when bed reaches" value={bed} unit="°C" min={BREATH_LIMITS.bedTrigger.min} max={BREATH_LIMITS.bedTrigger.max} step={5} onChange={setBed} />
          ) : null}
          <Button
            label="Apply"
            tone="primary"
            color={colors.ink}
            onPress={() =>
              send(() => [
                ...breathCommands.setTarget(mode, target),
                ...(mode === BreathMode.Auto ? breathCommands.setBedTrigger(bed) : []),
              ])
            }
          />
        </Card>
      ) : null}

      <Card>
        <SectionLabel>Filament drying</SectionLabel>
        <Segmented options={PRESETS} value={preset} color={heat} onChange={choosePreset} />
        <Stepper label="Temperature" value={dryTemp} unit="°C" min={BREATH_LIMITS.dryingTemp.min} max={BREATH_LIMITS.dryingTemp.max} onChange={setDryTemp} />
        <Stepper label="Time" value={dryHours} unit="h" min={BREATH_LIMITS.dryingHours.min} max={BREATH_LIMITS.dryingHours.max} onChange={setDryHours} />
        {drying ? (
          <Button label="Stop drying" tone="danger" onPress={() => send(() => breathCommands.stopDrying())} />
        ) : (
          <Button
            label={`Dry for ${dryHours} h at ${dryTemp}°C`}
            tone="primary"
            color={heat}
            onPress={() => send(() => breathCommands.startDrying({ preset, temp: dryTemp, hours: dryHours }))}
          />
        )}
        <Text style={styles.help}>The Panda Breath stops drying after 12 hours on its own.</Text>
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) => StyleSheet.create({
  stack: { gap: space.lg },
  side: { gap: space.md },
  help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
});
