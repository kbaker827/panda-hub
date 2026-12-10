import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { AUTOMATION_LIMITS, type Automation, type DeviceView } from '@panda-hub/core';
import type { DeviceSource } from '../data/source';
import { errorMessage } from '../data/source';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { Button, Card, SectionLabel, Segmented, Stepper } from './ui';

interface Props {
  readonly source: DeviceSource;
  readonly pwr: DeviceView;
  readonly printers: readonly DeviceView[];
}

function automationId(pwrId: string): string {
  return `pwr-off-${pwrId}`.replace(/[^a-z0-9-]/gi, '-').slice(0, 40);
}

/** On a Panda PWR's page: switch it off a while after a Snapmaker U1 finishes printing. Bridge only. */
export function PowerOffAfterPrintCard({ source, pwr, printers }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [all, setAll] = useState<readonly Automation[] | null>(null);
  const [printerId, setPrinterId] = useState<string | null>(null);
  const [delay, setDelay] = useState(10);
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const id = automationId(pwr.id);

  useEffect(() => {
    if (!source.automations) return;
    let live = true;
    source
      .automations()
      .then((list) => {
        if (!live) return;
        setAll(list);
        const mine = list.find((item) => item.id === id);
        if (mine) {
          setPrinterId(mine.printerId);
          setDelay(mine.delayMinutes);
          setEnabled(mine.enabled);
        }
      })
      .catch((error: unknown) => setStatus(errorMessage(error)));
    return () => {
      live = false;
    };
  }, [source, id]);

  if (!source.saveAutomations || all === null) return null;
  const chosen = printerId ?? printers[0]?.id ?? null;

  const save = async (nextEnabled: boolean) => {
    if (!source.saveAutomations || !chosen) return;
    setSaving(true);
    setStatus(null);
    const mine: Automation = { id, type: 'pwr-off-after-print', enabled: nextEnabled, printerId: chosen, pwrId: pwr.id, delayMinutes: delay };
    try {
      const saved = await source.saveAutomations([...all.filter((item) => item.id !== id), mine]);
      setAll(saved);
      setEnabled(nextEnabled);
      setStatus(nextEnabled ? 'Saved. Panda Hub needs to keep running for this to work.' : 'Turned off.');
    } catch (error) {
      setStatus(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card accent={colors.power}>
      <SectionLabel>Switch off after a print</SectionLabel>
      {printers.length === 0 ? (
        <Text style={styles.help}>Add your Snapmaker U1 to Panda Hub to switch this Panda PWR off when a print finishes.</Text>
      ) : (
        <>
          {printers.length > 1 ? (
            <Segmented options={printers.map((printer) => ({ value: printer.id, label: printer.name }))} value={chosen ?? ''} color={colors.power} onChange={setPrinterId} />
          ) : (
            <Text style={styles.help}>Printer: {printers[0]?.name}</Text>
          )}
          <Stepper
            label="Wait after the print"
            value={delay}
            unit="min"
            min={AUTOMATION_LIMITS.delayMinutes.min}
            max={AUTOMATION_LIMITS.delayMinutes.max}
            step={5}
            onChange={setDelay}
          />
          <Button
            label={saving ? 'Saving…' : enabled ? 'Save changes' : 'Turn on'}
            tone="primary"
            color={colors.power}
            disabled={saving || !chosen}
            onPress={() => void save(true)}
          />
          {enabled ? <Button label="Turn off" disabled={saving} onPress={() => void save(false)} /> : null}
          <Text style={styles.help}>
            After a finished print (not a cancelled or failed one), Panda Hub waits this long, then until the nozzle is {AUTOMATION_LIMITS.coolNozzleC}°C or cooler, then switches the power off. A new print cancels it.
          </Text>
        </>
      )}
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
    status: { fontFamily: fonts.body, fontSize: 13, color: colors.ink },
  });
