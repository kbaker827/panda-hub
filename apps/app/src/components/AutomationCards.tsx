/**
 * Automation settings on device pages. They run in the bridge or the desktop app, which stay
 * connected; a phone talking to devices directly has nowhere to run them, so they only show
 * when the source can save automations.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { AUTOMATION_LIMITS, type Automation, type AutomationType, type DeviceView } from '@panda-hub/core';
import type { DeviceSource } from '../data/source';
import { errorMessage } from '../data/source';
import { fonts, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { Button, Card, SectionLabel, Segmented, Stepper } from './ui';

function automationId(type: AutomationType, deviceId: string): string {
  const short: Record<AutomationType, string> = {
    'pwr-off-after-print': 'pwr-off',
    'breath-with-print': 'breath-print',
    'pwr-off-after-drying': 'pwr-dry',
    'pwr-off-at-time': 'pwr-time',
  };
  return `${short[type]}-${deviceId}`.replace(/[^a-z0-9-]/gi, '-').slice(0, 40);
}

/** Loads one automation by id and saves it into the latest list, so edits from elsewhere aren't lost. */
function useAutomation<T extends Automation>(source: DeviceSource, id: string, type: T['type']) {
  const [current, setCurrent] = useState<T | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!source.automations) return undefined;
    let live = true;
    source
      .automations()
      .then((list) => {
        if (!live) return;
        const mine = list.find((item) => item.id === id && item.type === type);
        setCurrent((mine as T | undefined) ?? null);
        setLoaded(true);
      })
      .catch((error: unknown) => setStatus(errorMessage(error)));
    return () => {
      live = false;
    };
  }, [source, id, type]);

  const save = useCallback(
    async (next: T, done: string) => {
      if (!source.automations || !source.saveAutomations) return;
      setSaving(true);
      setStatus(null);
      try {
        const latest = await source.automations();
        await source.saveAutomations([...latest.filter((item) => item.id !== id), next]);
        setCurrent(next);
        setStatus(done);
      } catch (error) {
        setStatus(errorMessage(error));
      } finally {
        setSaving(false);
      }
    },
    [source, id],
  );

  return { current, loaded: loaded && Boolean(source.saveAutomations), status, saving, save };
}

interface ShellProps {
  readonly title: string;
  readonly color: string;
  readonly enabled: boolean;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly status: string | null;
  readonly help: string;
  readonly onSave: (enabled: boolean) => void;
  readonly children: ReactNode;
}

function AutomationShell({ title, color, enabled, saving, canSave, status, help, onSave, children }: ShellProps) {
  const styles = useThemedStyles(createStyles);
  return (
    <Card accent={color}>
      <SectionLabel>{title}</SectionLabel>
      {children}
      <Button label={saving ? 'Saving…' : enabled ? 'Save changes' : 'Turn on'} tone="primary" color={color} disabled={saving || !canSave} onPress={() => onSave(true)} />
      {enabled ? <Button label="Turn off" disabled={saving} onPress={() => onSave(false)} /> : null}
      <Text style={styles.help}>{help}</Text>
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </Card>
  );
}

function DevicePicker({ devices, value, color, label, onChange }: { devices: readonly DeviceView[]; value: string | null; color: string; label: string; onChange: (id: string) => void }) {
  const styles = useThemedStyles(createStyles);
  if (devices.length === 1) return <Text style={styles.help}>{label}: {devices[0]?.name}</Text>;
  return <Segmented options={devices.map((device) => ({ value: device.id, label: device.name }))} value={value ?? ''} color={color} onChange={onChange} />;
}

const KEEP_RUNNING = 'Saved. Panda Hub needs to keep running for this to work.';

interface PwrCardProps {
  readonly source: DeviceSource;
  readonly pwr: DeviceView;
  readonly printers: readonly DeviceView[];
}

/** Switch a Panda PWR off a while after a Snapmaker U1 finishes printing. */
export function PowerOffAfterPrintCard({ source, pwr, printers }: PwrCardProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const id = automationId('pwr-off-after-print', pwr.id);
  const { current, loaded, status, saving, save } = useAutomation<Extract<Automation, { type: 'pwr-off-after-print' }>>(source, id, 'pwr-off-after-print');
  const [printerId, setPrinterId] = useState<string | null>(null);
  const [delay, setDelay] = useState<number | null>(null);
  if (!loaded) return null;
  const chosen = printerId ?? current?.printerId ?? printers[0]?.id ?? null;
  const minutes = delay ?? current?.delayMinutes ?? 10;
  return (
    <AutomationShell
      title="Switch off after a print"
      color={colors.power}
      enabled={current?.enabled ?? false}
      saving={saving}
      canSave={chosen !== null}
      status={status}
      help={`After a finished print (not a cancelled or failed one), Panda Hub waits this long, then until the nozzle is ${AUTOMATION_LIMITS.coolNozzleC}°C or cooler, then switches the power off. A new print cancels it.`}
      onSave={(enabled) => {
        if (chosen) void save({ id, type: 'pwr-off-after-print', enabled, printerId: chosen, pwrId: pwr.id, delayMinutes: minutes }, enabled ? KEEP_RUNNING : 'Turned off.');
      }}
    >
      {printers.length === 0 ? (
        <Text style={styles.help}>Add your Snapmaker U1 to Panda Hub to use this.</Text>
      ) : (
        <>
          <DevicePicker devices={printers} value={chosen} color={colors.power} label="Printer" onChange={setPrinterId} />
          <Stepper label="Wait after the print" value={minutes} unit="min" min={AUTOMATION_LIMITS.delayMinutes.min} max={AUTOMATION_LIMITS.delayMinutes.max} step={5} onChange={setDelay} />
        </>
      )}
    </AutomationShell>
  );
}

/** Switch a Panda PWR off a while after a Panda Breath finishes drying filament. */
export function PowerOffAfterDryingCard({ source, pwr, breaths }: { source: DeviceSource; pwr: DeviceView; breaths: readonly DeviceView[] }) {
  const { colors } = useTheme();
  const id = automationId('pwr-off-after-drying', pwr.id);
  const { current, loaded, status, saving, save } = useAutomation<Extract<Automation, { type: 'pwr-off-after-drying' }>>(source, id, 'pwr-off-after-drying');
  const [breathId, setBreathId] = useState<string | null>(null);
  const [delay, setDelay] = useState<number | null>(null);
  if (!loaded || breaths.length === 0) return null;
  const chosen = breathId ?? current?.breathId ?? breaths[0]?.id ?? null;
  const minutes = delay ?? current?.delayMinutes ?? 15;
  return (
    <AutomationShell
      title="Switch off after drying"
      color={colors.power}
      enabled={current?.enabled ?? false}
      saving={saving}
      canSave={chosen !== null}
      status={status}
      help="When the Panda Breath finishes drying filament, Panda Hub waits this long and switches this Panda PWR off. Starting another drying run cancels it."
      onSave={(enabled) => {
        if (chosen) void save({ id, type: 'pwr-off-after-drying', enabled, breathId: chosen, pwrId: pwr.id, delayMinutes: minutes }, enabled ? KEEP_RUNNING : 'Turned off.');
      }}
    >
      <DevicePicker devices={breaths} value={chosen} color={colors.power} label="Panda Breath" onChange={setBreathId} />
      <Stepper label="Wait after drying" value={minutes} unit="min" min={AUTOMATION_LIMITS.delayMinutes.min} max={AUTOMATION_LIMITS.delayMinutes.max} step={5} onChange={setDelay} />
    </AutomationShell>
  );
}

/** Switch a Panda PWR off every day at a set time, unless its printer is printing. */
export function PowerOffAtTimeCard({ source, pwr, printers }: PwrCardProps) {
  const { colors } = useTheme();
  const id = automationId('pwr-off-at-time', pwr.id);
  const { current, loaded, status, saving, save } = useAutomation<Extract<Automation, { type: 'pwr-off-at-time' }>>(source, id, 'pwr-off-at-time');
  const [hour, setHour] = useState<number | null>(null);
  const [minute, setMinute] = useState<number | null>(null);
  const [printerId, setPrinterId] = useState<string | null | undefined>(undefined);
  if (!loaded) return null;
  const [savedHour, savedMinute] = (current?.time ?? '23:00').split(':').map(Number);
  const h = hour ?? savedHour ?? 23;
  const m = minute ?? savedMinute ?? 0;
  const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const guard = printerId === undefined ? (current?.printerId ?? printers[0]?.id ?? null) : printerId;
  const guardOptions = [{ value: '', label: 'Any time' }, ...printers.map((printer) => ({ value: printer.id, label: `Not while ${printer.name} prints` }))];
  return (
    <AutomationShell
      title="Switch off every day"
      color={colors.power}
      enabled={current?.enabled ?? false}
      saving={saving}
      canSave
      status={status}
      help={`Every day at ${time} (this computer's time), Panda Hub switches this Panda PWR off. With a printer chosen, it leaves the power on while that printer prints and tells you.`}
      onSave={(enabled) => void save({ id, type: 'pwr-off-at-time', enabled, pwrId: pwr.id, time, printerId: guard }, enabled ? KEEP_RUNNING : 'Turned off.')}
    >
      <Stepper label="Hour" value={h} unit="h" min={0} max={23} onChange={setHour} />
      <Stepper label="Minute" value={m} unit="min" min={0} max={55} step={5} onChange={setMinute} />
      {printers.length > 0 ? <Segmented options={guardOptions} value={guard ?? ''} color={colors.power} onChange={(value) => setPrinterId(value === '' ? null : value)} /> : null}
    </AutomationShell>
  );
}

/** Run a Panda Breath while a Snapmaker U1 prints. */
export function BreathWithPrintCard({ source, breath, printers }: { source: DeviceSource; breath: DeviceView; printers: readonly DeviceView[] }) {
  const { colors } = useTheme();
  const id = automationId('breath-with-print', breath.id);
  const { current, loaded, status, saving, save } = useAutomation<Extract<Automation, { type: 'breath-with-print' }>>(source, id, 'breath-with-print');
  const [printerId, setPrinterId] = useState<string | null>(null);
  const [delay, setDelay] = useState<number | null>(null);
  if (!loaded || printers.length === 0) return null;
  const chosen = printerId ?? current?.printerId ?? printers[0]?.id ?? null;
  const minutes = delay ?? current?.offDelayMinutes ?? 0;
  return (
    <AutomationShell
      title="Run with a print"
      color={colors.heat}
      enabled={current?.enabled ?? false}
      saving={saving}
      canSave={chosen !== null}
      status={status}
      help="Panda Hub switches this Panda Breath on when the printer starts printing, and off when the print ends (after the wait). It's left alone while it's drying filament."
      onSave={(enabled) => {
        if (chosen) void save({ id, type: 'breath-with-print', enabled, printerId: chosen, breathId: breath.id, offDelayMinutes: minutes }, enabled ? KEEP_RUNNING : 'Turned off.');
      }}
    >
      <DevicePicker devices={printers} value={chosen} color={colors.heat} label="Printer" onChange={setPrinterId} />
      <Stepper label="Keep running after the print" value={minutes} unit="min" min={AUTOMATION_LIMITS.offDelayMinutes.min} max={AUTOMATION_LIMITS.offDelayMinutes.max} step={5} onChange={setDelay} />
    </AutomationShell>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
    status: { fontFamily: fonts.body, fontSize: 13, color: colors.ink },
  });
