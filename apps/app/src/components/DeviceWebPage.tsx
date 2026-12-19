import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { isDevicePage } from '@panda-hub/core';
import { useTheme, useThemedStyles } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import { Button } from './ui';

export interface DeviceWebPageProps {
  readonly url: string;
  readonly deviceName: string;
  readonly onUseControls: () => void;
}

const SLOW_MS = 10_000;

/** Phones: the device's own web page in a web view. The browser and desktop apps use DeviceWebPage.web.tsx. */
export function DeviceWebPage({ url, deviceName, onUseControls }: DeviceWebPageProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setSlow(false);
    if (!loading) return undefined;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [loading, attempt]);

  const retry = () => {
    setProblem(null);
    setLoading(true);
    setAttempt((value) => value + 1);
  };

  if (problem !== null) {
    return (
      <View style={styles.message}>
        <Text style={styles.title}>Couldn't open {deviceName}'s web page</Text>
        <Text style={styles.help}>{problem}</Text>
        <Button label="Try again" tone="primary" onPress={retry} />
        <Button label="Use Panda Hub controls" onPress={onUseControls} />
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.ink} />
          <Text style={styles.help}>{slow ? 'Still loading. The device may be off or on another Wi-Fi.' : `Loading ${url}`}</Text>
        </View>
      ) : null}
      <WebView
        key={attempt}
        source={{ uri: url }}
        style={styles.fill}
        originWhitelist={['*']}
        allowsBackForwardNavigationGestures
        onLoadEnd={() => setLoading(false)}
        onError={({ nativeEvent }) => setProblem(nativeEvent.description || 'The device did not answer.')}
        onHttpError={({ nativeEvent }) => {
          // Android also reports missing images and icons here; only the page itself matters.
          if (nativeEvent.url === url) setProblem(`The device answered ${nativeEvent.statusCode}, so it may not have a web page.`);
        }}
        onShouldStartLoadWithRequest={(request) => {
          if (request.url === 'about:blank' || isDevicePage(request.url, url)) return true;
          // The device's page stays in the app; links to other sites open in the phone's browser.
          if (request.isTopFrame !== false && /^https?:/i.test(request.url)) void Linking.openURL(request.url);
          return false;
        }}
      />
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    fill: { flex: 1 },
    loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
    message: { flex: 1, justifyContent: 'center', gap: space.md, padding: space.lg, maxWidth: 480, width: '100%', alignSelf: 'center' },
    title: { fontFamily: fonts.body, fontSize: 18, fontWeight: '700', color: colors.ink },
    help: { flexShrink: 1, fontFamily: fonts.body, fontSize: 14, color: colors.inkSoft, lineHeight: 20 },
  });
