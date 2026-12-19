import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { fonts, space, type Theme } from '../theme';
import { useTheme, useThemedStyles } from '../ThemeContext';

export function Card({ children, accent, style }: { children: ReactNode; accent?: string; style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.card, style]}>
      {accent ? <View style={[styles.cardStripe, { backgroundColor: accent }]} /> : null}
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return <Text style={styles.sectionLabel}>{children}</Text>;
}

/** A row that shows or hides what's under it, for things people rarely need. */
export function Disclosure({ label, startOpen = false, children }: { label: string; startOpen?: boolean; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(startOpen);
  return (
    <View style={styles.disclosure}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [styles.disclosureHead, pressed ? styles.buttonPressed : null]}
      >
        <Text style={styles.disclosureLabel}>{label}</Text>
        <Text style={styles.disclosureSign}>{open ? '−' : '+'}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly tone?: 'primary' | 'plain' | 'danger';
  readonly color?: string;
  readonly disabled?: boolean;
}

export function Button({ label, onPress, tone = 'plain', color: colorProp, disabled }: ButtonProps) {
  const { colors } = useTheme();
  const color = colorProp ?? colors.ink;
  const styles = useThemedStyles(createStyles);
  const filled = tone === 'primary';
  const edge = tone === 'danger' ? colors.danger : color;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.button,
        { borderColor: edge, backgroundColor: filled ? edge : colors.card },
        hovered && !disabled ? styles.buttonHover : null,
        pressed && !disabled ? styles.buttonPressed : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <Text style={[styles.buttonText, { color: filled ? colors.card : edge }]}>{label}</Text>
    </Pressable>
  );
}

interface SegmentedProps<T extends string | number> {
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T | null;
  readonly onChange: (value: T) => void;
  readonly color: string;
}

export function Segmented<T extends string | number>({ options, value, onChange, color }: SegmentedProps<T>) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.segmented} accessibilityRole="radiogroup">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected ? { backgroundColor: color } : null]}
          >
            <Text style={[styles.segmentText, selected ? styles.segmentTextSelected : null]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.switchRow}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.ok, false: colors.line }}
        ios_backgroundColor={colors.line}
        thumbColor="#FFFFFF"
        {...({ activeThumbColor: '#FFFFFF' } as object)} // react-native-web's own name for the "on" thumb colour
      />
    </View>
  );
}

interface StepperProps {
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
}

export function Stepper({ label, value, unit, min, max, step = 1, onChange }: StepperProps) {
  const styles = useThemedStyles(createStyles);
  const set = (next: number) => onChange(Math.max(min, Math.min(max, next)));
  return (
    <View style={styles.stepperRow}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable accessibilityLabel={`Lower ${label}`} onPress={() => set(value - step)} style={styles.stepperButton} disabled={value <= min}>
          <Text style={[styles.stepperSign, value <= min ? styles.disabled : null]}>−</Text>
        </Pressable>
        <Text style={styles.stepperValue} accessibilityLiveRegion="polite">
          {value}
          <Text style={styles.stepperUnit}>{unit}</Text>
        </Text>
        <Pressable accessibilityLabel={`Raise ${label}`} onPress={() => set(value + step)} style={styles.stepperButton} disabled={value >= max}>
          <Text style={[styles.stepperSign, value >= max ? styles.disabled : null]}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function Reading({ label, value, unit, big, color: colorProp }: { label: string; value: string; unit?: string; big?: boolean; color?: string }) {
  const { colors } = useTheme();
  const color = colorProp ?? colors.ink;
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.reading}>
      <Text style={styles.readingLabel}>{label}</Text>
      <Text style={[big ? styles.readingBig : styles.readingValue, { color }]}>
        {value}
        {unit ? <Text style={styles.readingUnit}>{unit}</Text> : null}
      </Text>
    </View>
  );
}

export function Row({ children, gap = space.md }: { children: ReactNode; gap?: number }) {
  const styles = useThemedStyles(createStyles);
  return <View style={[styles.row, { gap }]}>{children}</View>;
}

export function Badge({ label, color }: { label: string; color: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <View style={[styles.badgeDot, { backgroundColor: color }]} />
      <Text style={[styles.badgeText, { color }]}>{label}</Text>
    </View>
  );
}

export function formatTemp(value: number | null): string {
  return value === null ? '--' : value.toFixed(1);
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return '--';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${String(minutes).padStart(2, '0')}m` : `${minutes}m`;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function formatAgo(timestamp: number | null, now: number = Date.now()): string {
  if (timestamp === null) return 'never';
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

const createStyles = ({ colors, outline }: Theme) => StyleSheet.create({
  card: { ...outline, borderColor: colors.rule, borderRadius: 16, backgroundColor: colors.card, flexDirection: 'row', overflow: 'hidden' },
  cardStripe: { width: 4 },
  cardBody: { flex: 1, padding: space.lg, gap: space.lg },
  sectionLabel: { fontFamily: fonts.body, fontSize: 16, fontWeight: '700', color: colors.ink },
  disclosure: { gap: space.lg },
  disclosureHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, borderTopWidth: 1, borderTopColor: colors.rule },
  disclosureLabel: { fontFamily: fonts.body, fontSize: 16, fontWeight: '600', color: colors.ink },
  disclosureSign: { fontFamily: fonts.body, fontSize: 24, color: colors.inkSoft },
  button: { ...outline, paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  buttonHover: { opacity: 0.85 },
  buttonPressed: { opacity: 0.6 },
  buttonText: { fontFamily: fonts.body, fontWeight: '600', fontSize: 15 },
  disabled: { opacity: 0.35 },
  segmented: { flexDirection: 'row', padding: 3, gap: 2, borderRadius: 12, backgroundColor: colors.rule },
  segment: { flex: 1, paddingHorizontal: space.xs, paddingVertical: 8, alignItems: 'center', minHeight: 40, justifyContent: 'center', borderRadius: 9 },
  segmentText: { fontFamily: fonts.body, fontWeight: '600', color: colors.ink },
  segmentTextSelected: { color: colors.card },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 48 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  stepperLabel: { fontFamily: fonts.body, fontSize: 15, color: colors.ink, flexShrink: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.rule },
  stepperButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  stepperSign: { fontSize: 22, color: colors.ink, fontWeight: '600' },
  stepperValue: { fontFamily: fonts.body, fontWeight: '600', fontVariant: ['tabular-nums'], fontSize: 18, minWidth: 64, textAlign: 'center', color: colors.ink },
  stepperUnit: { fontSize: 12, color: colors.inkSoft },
  reading: { gap: 2 },
  readingLabel: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
  readingValue: { fontFamily: fonts.body, fontSize: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  readingBig: { fontFamily: fonts.body, fontSize: 56, lineHeight: 64, fontWeight: '600', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  readingUnit: { fontSize: 14, color: colors.inkSoft },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  badgeDot: { width: 8, height: 8, borderRadius: 4 },
  badgeText: { fontFamily: fonts.body, fontSize: 13, fontWeight: '600' },
});
