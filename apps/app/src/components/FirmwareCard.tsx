import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import type { DeviceView, FirmwareJob, FirmwareStatus } from '@panda-hub/core';
import { errorMessage, type DeviceSource } from '../data/source';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import { confirmAction } from './confirm';
import { Button, Card, SectionLabel, formatAgo } from './ui';

const FOLLOW_MS = 1500;

function isBusy(job: FirmwareJob | null | undefined): boolean {
  return job?.stage === 'downloading' || job?.stage === 'installing' || job?.stage === 'restarting';
}

/** The device's firmware status: checked when shown, and followed closely while an update runs. */
export function useFirmware(source: DeviceSource, device: DeviceView) {
  const [status, setStatus] = useState<FirmwareStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  const { id } = device;
  const version = 'firmware' in device.state ? device.state.firmware : null;

  const load = useCallback(
    async (force: boolean) => {
      if (!source.firmware) return;
      try {
        const next = await source.firmware(id, force);
        if (alive.current) setStatus(next);
      } catch {
        // An older bridge doesn't know about firmware: keep what there is, or show nothing.
      }
    },
    [source, id],
  );

  useEffect(() => {
    alive.current = true;
    if (version !== null) void load(false);
    return () => {
      alive.current = false;
    };
  }, [load, version]);

  const busy = isBusy(status?.job);
  useEffect(() => {
    if (!busy) return undefined;
    const timer = setInterval(() => void load(false), FOLLOW_MS);
    return () => clearInterval(timer);
  }, [busy, load]);

  return {
    status,
    checking,
    busy,
    problem,
    check: async () => {
      setChecking(true);
      setProblem(null);
      await load(true);
      if (alive.current) setChecking(false);
    },
    install: async (target: string) => {
      if (!source.installFirmware) return;
      setProblem(null);
      setStatus((now) => (now ? { ...now, job: { stage: 'downloading', version: target, error: null } } : now));
      try {
        const next = await source.installFirmware(id, target);
        if (alive.current) setStatus(next);
      } catch (error) {
        if (alive.current) setProblem(errorMessage(error));
        await load(false);
      }
    },
  };
}

const STAGES: Readonly<Record<FirmwareJob['stage'], string>> = {
  downloading: 'Downloading and checking the firmware…',
  installing: 'Installing. Keep the app open and don’t unplug the device.',
  restarting: 'Installed. Waiting for the device to restart…',
  done: 'Update finished.',
  failed: 'The update didn’t finish.',
};

interface Props {
  readonly source: DeviceSource;
  readonly device: DeviceView;
  /** Opens the printer's own touchscreen, where a U1 updates itself. */
  readonly onOpenScreen: () => void;
}

/** The device's own firmware: its version, and a button to update it. Hidden for devices Panda Hub can't update. */
export function FirmwareCard({ source, device, onOpenScreen }: Props) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { status, checking, busy, problem, check, install } = useFirmware(source, device);
  if (!status || status.method === null) return null;
  const { job, latest, available, notesUrl } = status;

  const confirm = (version: string) =>
    confirmAction(
      `Update ${device.name}?`,
      `This installs ${version} and restarts the device, which takes a minute or two. Keep Panda Hub open and don't unplug the device until it's done.`,
      'Update',
      () => void install(version),
    );

  let text: string;
  if (busy && job) text = STAGES[job.stage];
  else if (!status.enabled) text = 'Update checks are turned off on the bridge.';
  else if (checking) text = 'Checking for new firmware…';
  else if (status.error) text = status.error;
  else if (available && status.method === 'printer') text = `${latest} is available. The printer installs it itself: use the Firmware Version page on its screen.`;
  else if (available) text = `${latest} is available.`;
  else if (status.checkedAt !== null) text = `Up to date. Checked ${formatAgo(status.checkedAt)}.`;
  else text = 'Not checked yet.';

  return (
    <Card accent={available || busy ? colors.ok : undefined}>
      <SectionLabel>Firmware</SectionLabel>
      <Text style={styles.version}>{status.current ?? 'Unknown version'}</Text>
      <View style={styles.row} accessibilityLiveRegion="polite">
        {busy ? <ActivityIndicator color={colors.ink} /> : null}
        <Text style={styles.help}>{text}</Text>
      </View>
      {!busy && job?.stage === 'done' && !available ? <Text style={styles.done}>Updated to {job.version}.</Text> : null}
      {!busy && job?.stage === 'failed' ? <Text style={styles.error}>{job.error ?? STAGES.failed}</Text> : null}
      {problem ? <Text style={styles.error}>{problem}</Text> : null}
      {busy ? null : (
        <View style={styles.buttons}>
          {available && latest && status.method === 'app' ? <Button label={`Update to ${latest}`} tone="primary" color={colors.ok} onPress={() => confirm(latest)} /> : null}
          {available && status.method === 'printer' ? <Button label="Open the printer's screen" tone="primary" color={colors.ok} onPress={onOpenScreen} /> : null}
          <Button label="Check for updates" disabled={checking || !status.enabled} onPress={() => void check()} />
          {available && notesUrl ? <Button label="What's new" onPress={() => void Linking.openURL(notesUrl)} /> : null}
        </View>
      )}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    version: { fontFamily: fonts.body, fontSize: 17, fontWeight: '600', color: colors.ink },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    help: { flexShrink: 1, fontFamily: fonts.body, fontSize: 14, color: colors.inkSoft, lineHeight: 20 },
    done: { fontFamily: fonts.body, fontSize: 14, fontWeight: '600', color: colors.ok },
    error: { fontFamily: fonts.body, fontSize: 14, color: colors.danger, lineHeight: 20 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  });
