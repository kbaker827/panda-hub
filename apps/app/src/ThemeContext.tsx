import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { themes, type ColorScheme, type Theme } from './theme';

/** What the user picked: follow the phone or computer, or always light or dark. */
export type Appearance = 'system' | ColorScheme;

const STORAGE_KEY = 'panda-hub/appearance/v1';

interface ThemeContextValue {
  readonly theme: Theme;
  readonly appearance: Appearance;
  setAppearance(next: Appearance): void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: themes.light,
  appearance: 'system',
  setAppearance: () => undefined,
});

function isAppearance(value: unknown): value is Appearance {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [appearance, setAppearanceState] = useState<Appearance>('system');

  // Load the saved choice once; until it arrives, follow the system.
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (!cancelled && isAppearance(saved)) setAppearanceState(saved);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const scheme: ColorScheme = appearance === 'system' ? (system === 'dark' ? 'dark' : 'light') : appearance;
  const theme = themes[scheme];

  // Browsers: match scrollbars, form controls and the page behind the app.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.colorScheme = scheme;
    document.body.style.backgroundColor = theme.colors.paper;
  }, [scheme, theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      appearance,
      setAppearance(next) {
        setAppearanceState(next);
        AsyncStorage.setItem(STORAGE_KEY, next).catch(() => undefined);
      },
    }),
    [theme, appearance],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** The current theme's colours, accents, outline and shadow. */
export function useTheme(): Theme {
  return useContext(ThemeContext).theme;
}

export function useAppearance(): Omit<ThemeContextValue, 'theme'> & { readonly scheme: ColorScheme } {
  const { appearance, setAppearance, theme } = useContext(ThemeContext);
  return { appearance, setAppearance, scheme: theme.scheme };
}

const styleCache = new WeakMap<object, Map<ColorScheme, unknown>>();

/** Build a component's styles for the current theme, once per theme. */
export function useThemedStyles<T>(factory: (theme: Theme) => T): T {
  const theme = useTheme();
  let byScheme = styleCache.get(factory);
  if (!byScheme) {
    byScheme = new Map();
    styleCache.set(factory, byScheme);
  }
  if (!byScheme.has(theme.scheme)) byScheme.set(theme.scheme, factory(theme));
  return byScheme.get(theme.scheme) as T;
}
