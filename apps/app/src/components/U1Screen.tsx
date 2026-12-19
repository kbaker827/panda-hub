import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { u1FirmwareConfigUrl, u1ScreenUrl } from '@panda-hub/core';
import { useThemedStyles } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import { DeviceWebPage } from './DeviceWebPage';
import { Button } from './ui';

interface Props {
  readonly host: string;
  readonly deviceName: string;
  readonly on: boolean;
  readonly otherTab: string;
  readonly onOtherTab: () => void;
}

/** The U1's own touchscreen, shared by Paxx firmware. Taps here press the printer's real screen. */
export function U1Screen({ host, on, ...page }: Props) {
  const styles = useThemedStyles(createStyles);
  const [settings, setSettings] = useState(false);
  if (on) return <DeviceWebPage key="screen" url={u1ScreenUrl(host)} touchscreen {...page} />;
  if (settings) return <DeviceWebPage key="settings" url={u1FirmwareConfigUrl(host)} {...page} />;
  return (
    <View style={styles.message}>
      <Text style={styles.title}>Remote Screen is off on your printer</Text>
      <Text style={styles.help}>
        Your U1 runs Paxx firmware, which can show the printer's touchscreen here. In Firmware Config, find Remote Screen under Web and
        choose Enabled. The screen then appears here by itself.
      </Text>
      <Button label="Open Firmware Config" tone="primary" onPress={() => setSettings(true)} />
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    message: { flex: 1, justifyContent: 'center', gap: space.lg, padding: space.lg, maxWidth: 480, width: '100%', alignSelf: 'center' },
    title: { fontFamily: fonts.body, fontSize: 20, fontWeight: '700', color: colors.ink },
    help: { fontFamily: fonts.body, fontSize: 15, color: colors.inkSoft, lineHeight: 22 },
  });
