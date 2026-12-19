import { createElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useThemedStyles } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import type { DeviceWebPageProps } from './DeviceWebPage';

/**
 * Browser and desktop: the device's page in a frame, loaded straight from the device.
 * The sandbox lets the page work but not replace Panda Hub or open windows.
 */
export function DeviceWebPage({ url, deviceName, otherTab, touchscreen = false }: DeviceWebPageProps) {
  const styles = useThemedStyles(createStyles);
  const blocked = typeof window !== 'undefined' && window.location.protocol === 'https:';
  return (
    <View style={styles.fill}>
      {/* A browser doesn't tell the app when a frame fails to load, so the way out is always shown. */}
      <Text style={styles.help}>
        {blocked
          ? "This page is on HTTPS, so the browser won't show the device's plain HTTP page here. Use Open in browser."
          : `Blank or an error below? This computer may not reach the device, or it has no ${touchscreen ? 'screen to show' : 'web page'}. Use ${otherTab} instead.`}
      </Text>
      {blocked
        ? null
        : createElement('iframe', {
            src: url,
            title: `${deviceName} ${touchscreen ? 'screen' : 'web page'}`,
            sandbox: 'allow-scripts allow-same-origin allow-forms allow-modals',
            referrerPolicy: 'no-referrer',
            style: { flex: 1, width: '100%', border: 0, backgroundColor: touchscreen ? '#1a1a1a' : '#fff', colorScheme: 'light' },
          })}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    fill: { flex: 1 },
    help: { fontFamily: fonts.body, fontSize: 12, color: colors.inkSoft, paddingHorizontal: space.lg, paddingBottom: space.sm },
  });
