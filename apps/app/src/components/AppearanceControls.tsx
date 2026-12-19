import { Pressable, StyleSheet, Text } from 'react-native';
import { useAppearance, useTheme, useThemedStyles, type Appearance } from '../ThemeContext';
import { fonts, space, type Theme } from '../theme';
import { Card, SectionLabel, Segmented } from './ui';

const OPTIONS: readonly { readonly value: Appearance; readonly label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** One tap between light and dark. Choosing either stops following the system until "System" is picked again. */
export function ThemeToggle() {
  const { scheme, setAppearance } = useAppearance();
  const styles = useThemedStyles(createStyles);
  const dark = scheme === 'dark';
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel="Dark mode"
      accessibilityState={{ checked: dark }}
      onPress={() => setAppearance(dark ? 'light' : 'dark')}
      style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
    >
      <Text style={styles.toggleText}>{dark ? '☀' : '☾'}</Text>
    </Pressable>
  );
}

/** The Menu button at the top of the home screen; opens Appearance and updates. */
export function MenuButton({ open, onPress }: { open: boolean; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={open ? 'Close menu' : 'Menu'}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
    >
      <Text style={styles.toggleText}>{open ? '✕' : '☰'}</Text>
    </Pressable>
  );
}

/** Follow the phone or computer, or always use light or dark. */
export function AppearanceCard() {
  const { appearance, setAppearance, scheme } = useAppearance();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <Card>
      <SectionLabel>Appearance</SectionLabel>
      <Segmented options={OPTIONS} value={appearance} color={colors.ink} onChange={setAppearance} />
      <Text style={styles.help}>
        {appearance === 'system'
          ? `Following your ${typeof document === 'undefined' ? 'device' : 'system'} setting (${scheme} right now).`
          : `Always ${appearance}. Pick System to follow your device again.`}
      </Text>
    </Card>
  );
}

const createStyles = ({ colors, outline }: Theme) =>
  StyleSheet.create({
    toggle: { ...outline, borderColor: colors.rule, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
    pressed: { opacity: 0.6 },
    toggleText: { fontFamily: fonts.body, fontSize: 18, color: colors.ink },
    help: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
  });
