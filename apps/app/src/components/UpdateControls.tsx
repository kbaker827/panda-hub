import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { DeviceSource, UpdateInfo } from '../data/source';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import { Button, Card, SectionLabel, formatAgo } from './ui';

/** Look again this often while the app stays open; the bridge caches GitHub's answer too. */
const RECHECK_MS = 6 * 60 * 60 * 1000;

export interface UpdateState {
  readonly info: UpdateInfo | null;
  readonly checking: boolean;
  /** False when this app can't check (phones update through their store). */
  readonly supported: boolean;
  checkNow(): void;
}

export function useUpdateCheck(source: DeviceSource): UpdateState {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const supported = typeof source.checkForUpdate === 'function';

  const run = useCallback(
    (force: boolean) => {
      if (!source.checkForUpdate) return;
      setChecking(true);
      source
        .checkForUpdate(force)
        .then((next) => setInfo(next))
        .finally(() => setChecking(false));
    },
    [source],
  );

  useEffect(() => {
    run(false);
    const timer = setInterval(() => run(false), RECHECK_MS);
    return () => clearInterval(timer);
  }, [run]);

  return { info, checking, supported, checkNow: () => run(true) };
}

function openRelease(url: string | null): void {
  if (url) void Linking.openURL(url);
}

function label(version: string | null): string {
  if (!version) return 'unknown';
  return version.startsWith('v') ? version : `v${version}`;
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
          <Text style={styles.help}>You have {label(info.current)}. Download the new version from GitHub and install it over this one.</Text>
        </View>
        <Button label="Download" tone="primary" color={colors.ok} onPress={() => openRelease(info.url)} />
      </View>
    </Card>
  );
}

/** Which version is running, and a button to check for a newer one now. */
export function AboutCard({ update }: { update: UpdateState }) {
  const styles = useThemedStyles(createStyles);
  const { info, checking, supported } = update;

  let status: string;
  if (!supported) status = 'Phone apps update through the App Store or Google Play.';
  else if (checking) status = 'Checking GitHub for a newer release…';
  else if (!info) status = "Couldn't reach the bridge to check for updates.";
  else if (!info.enabled) status = 'Update checks are turned off on the bridge.';
  else if (info.error) status = info.error;
  else if (info.available) status = `${label(info.latest)} is available.`;
  else if (info.checkedAt !== null) status = `You're up to date. Checked ${formatAgo(info.checkedAt)}.`;
  else status = 'Not checked yet.';

  return (
    <Card>
      <SectionLabel>About</SectionLabel>
      <Text style={styles.version}>Panda Hub {supported ? label(info?.current ?? null) : ''}</Text>
      <Text style={styles.help}>{status}</Text>
      {supported ? (
        <View style={styles.buttons}>
          <Button label={checking ? 'Checking…' : 'Check for updates'} disabled={checking || info?.enabled === false} onPress={update.checkNow} />
          {info?.available ? <Button label={`Download ${label(info.latest)}`} tone="primary" onPress={() => openRelease(info.url)} /> : null}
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
  });
