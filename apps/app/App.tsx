import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useDevices } from './src/data/useDevices';
import { useAlertNotifications } from './src/notifications/useAlertNotifications';
import { DeviceScreen } from './src/screens/DeviceScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { ThemeProvider, useTheme, useThemedStyles } from './src/ThemeContext';
import { fonts, space, type Theme } from './src/theme';

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Main />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Main() {
  const api = useDevices();
  // Alerts pop up from any screen, not just home.
  const notifications = useAlertNotifications(api.source);
  const theme = useTheme();
  const styles = useThemedStyles(createStyles);
  const [openId, setOpenId] = useState<string | null>(null);
  const device = openId ? api.devices.find((item) => item.id === openId) : undefined;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      {api.error ? (
        <Pressable accessibilityRole="alert" onPress={api.clearError} style={styles.banner}>
          <Text style={styles.bannerText}>{api.error}</Text>
          <Text style={styles.bannerDismiss}>Dismiss</Text>
        </Pressable>
      ) : null}
      <View style={styles.body}>
        {device ? <DeviceScreen api={api} device={device} onBack={() => setOpenId(null)} /> : <HomeScreen api={api} notifications={notifications} onOpen={setOpenId} />}
      </View>
    </SafeAreaView>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.paper },
    body: { flex: 1 },
    banner: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: space.md,
      backgroundColor: colors.danger,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    bannerText: { flex: 1, color: colors.card, fontFamily: fonts.body, fontSize: 14 },
    bannerDismiss: { color: colors.card, fontFamily: fonts.mono, fontSize: 12, textDecorationLine: 'underline' },
  });
