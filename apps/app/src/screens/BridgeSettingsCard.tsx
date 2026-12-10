import { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';
import { Button, Card, SectionLabel } from '../components/ui';
import { loadBridgeSettings, saveBridgeSettings } from '../data/bridgeSource';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

/** Web only: where the bridge is, and its token when it's shared on the network. */
export function BridgeSettingsCard() {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [settings] = useState(loadBridgeSettings);
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState(settings.token);

  const save = () => {
    saveBridgeSettings({ url: url.trim(), token: token.trim() });
    window.location.reload();
  };

  return (
    <Card>
      <SectionLabel>Bridge</SectionLabel>
      <Text style={styles.help}>
        Browsers can't reach your devices directly, so the web app goes through the Panda Hub bridge running on a computer at home.
      </Text>
      <TextInput value={url} onChangeText={setUrl} autoCapitalize="none" accessibilityLabel="Bridge address" style={styles.input} />
      <TextInput
        value={token}
        onChangeText={setToken}
        placeholder="Token (only if the bridge asks for one)"
        placeholderTextColor={colors.inkSoft}
        secureTextEntry
        autoCapitalize="none"
        accessibilityLabel="Bridge token"
        style={styles.input}
      />
      <Button label="Save and reconnect" onPress={save} />
    </Card>
  );
}

const createStyles = ({ colors, outline }: Theme) => StyleSheet.create({
  help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft, lineHeight: 18 },
  input: { ...outline, minHeight: 44, paddingHorizontal: space.md, fontFamily: fonts.mono, fontSize: 14, color: colors.ink, backgroundColor: colors.paper },
});
