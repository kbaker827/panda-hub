import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import type { DeviceSource, UpdateInfo } from '../data/source';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import { Button, Card, SectionLabel, formatAgo } from './ui';

/** Look again this often while the app stays open; the bridge caches GitHub's answer too. */
const RECHECK_MS = 6 * 60 * 60 * 1000;

export interface UpdateState {
  readonly info: UpdateInfo | null;
  readonly checking: boolean;
  /** False when this copy can't check for updates. */
  readonly supported: boolean;
  /** "Restart to update" was pressed and the app is restarting. */
  readonly restarting: boolean;
  /** Why restarting failed, if it did. */
  readonly restartError: string | null;
  checkNow(): void;
  restartToUpdate(): void;
}

/** While a self-updating app downloads, look again often so "Restart to update" shows up soon. */
const RECHECK_DOWNLOADING_MS = 10 * 60 * 1000;

export function useUpdateCheck(source: DeviceSource): UpdateState {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);
  const supported = typeof source.checkForUpdate === 'function';

  const run = useCallback(
    (force: boolean) => {
      if (!source.checkForUpdate) return;
      setChecking(true);
      source
        .checkForUpdate(force)
        .then((next) => setInfo(next))
        .catch(() => setInfo(null))
        .finally(() => setChecking(false));
    },
    [source],
  );

  const downloading = Boolean(info?.available && info.selfUpdating && !info.readyToInstall);
  useEffect(() => {
    run(false);
    const timer = setInterval(() => run(false), downloading ? RECHECK_DOWNLOADING_MS : RECHECK_MS);
    return () => clearInterval(timer);
  }, [run, downloading]);

  const restartToUpdate = () => {
    if (!source.installUpdate) return;
    setRestarting(true);
    setRestartError(null);
    source.installUpdate().catch((error: unknown) => {
      setRestarting(false);
      setRestartError(error instanceof Error ? error.message : "Couldn't restart");
    });
  };

  return { info, checking, supported, restarting, restartError, checkNow: () => run(true), restartToUpdate };
}

function openRelease(url: string | null): void {
  if (url) void Linking.openURL(url);
}

function label(version: string | null): string {
  if (!version) return 'unknown';
  return version.startsWith('v') ? version : `v${version}`;
}

/** What to do about a newer release, for this kind of copy. */
function nextStep(info: UpdateInfo): string {
  if (info.selfUpdating && info.readyToInstall) return `${label(info.latest)} is downloaded. Restart Panda Hub to install it.`;
  if (info.selfUpdating) return `Panda Hub is downloading ${label(info.latest)} and will offer to restart when it's ready.`;
  if (Platform.OS === 'android') return 'Download the new APK and open it to install it over this one.';
  if (Platform.OS === 'ios') return 'Download the new .ipa and install it with AltStore or Sideloadly, as before.';
  return 'Download the new version from GitHub and install it over this one.';
}

/** The buttons for a newer release: restart, download the phone's file, or open the release page. */
function UpdateActions({ update, compact }: { update: UpdateState; compact?: boolean }) {
  const { colors } = useTheme();
  const { info, restarting } = update;
  if (!info?.available) return null;
  if (info.selfUpdating) {
    return info.readyToInstall ? (
      <Button label={restarting ? 'Restarting…' : 'Restart to update'} tone="primary" color={colors.ok} disabled={restarting} onPress={update.restartToUpdate} />
    ) : null;
  }
  const url = info.downloadUrl ?? info.url;
  return <Button label={compact ? 'Download' : `Download ${label(info.latest)}`} tone="primary" color={colors.ok} onPress={() => openRelease(url)} />;
}

/** A banner at the top of the home screen when a newer release is out. */
export function UpdateBanner({ update }: { update: UpdateState }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { info } = update;
  if (!info?.available) return null;
  return (
    <Card accent={colors.ok}>
      <View style={styles.bannerRow} accessibilityRole="alert">
        <View style={styles.bannerText}>
          <Text style={styles.bannerTitle}>Panda Hub {label(info.latest)} is available</Text>
          <Text style={styles.help}>You have {label(info.current)}. {nextStep(info)}</Text>
          {update.restartError ? <Text style={styles.error}>{update.restartError}</Text> : null}
        </View>
        <UpdateActions update={update} compact />
      </View>
    </Card>
  );
}

/** Which version is running, and a button to check for a newer one now. */
export function AboutCard({ update }: { update: UpdateState }) {
  const styles = useThemedStyles(createStyles);
  const { info, checking, supported } = update;

  let status: string;
  if (!supported) status = 'This copy of Panda Hub can\'t check for updates. New versions are on GitHub.';
  else if (checking) status = 'Checking GitHub for a newer release…';
  else if (!info) status = "Couldn't check for updates.";
  else if (!info.enabled) status = 'Update checks are turned off on the bridge.';
  else if (info.error) status = info.error;
  else if (info.available) status = `${label(info.latest)} is available. ${nextStep(info)}`;
  else if (info.checkedAt !== null) status = `You're up to date. Checked ${formatAgo(info.checkedAt)}.`;
  else status = 'Not checked yet.';

  return (
    <Card>
      <SectionLabel>About</SectionLabel>
      <Text style={styles.version}>Panda Hub {label(info?.current ?? null)}</Text>
      <Text style={styles.help}>{status}</Text>
      {update.restartError ? <Text style={styles.error}>{update.restartError}</Text> : null}
      {supported ? (
        <View style={styles.buttons}>
          <Button label={checking ? 'Checking…' : 'Check for updates'} disabled={checking || info?.enabled === false} onPress={update.checkNow} />
          <UpdateActions update={update} />
        </View>
      ) : null}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bannerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md },
    bannerText: { flex: 1, minWidth: 220, gap: 2 },
    bannerTitle: { fontFamily: fonts.body, fontSize: 16, fontWeight: '700', color: colors.ink },
    version: { fontFamily: fonts.mono, fontSize: 15, color: colors.ink },
    help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    error: { fontFamily: fonts.body, fontSize: 13, color: colors.danger },
  });
