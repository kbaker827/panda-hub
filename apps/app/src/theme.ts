import { Platform } from 'react-native';
import type { DeviceKind } from '@panda-hub/core';

/**
 * Warm paper, soft outlines and plenty of space, with one signal colour per job,
 * so the devices and their readings stand out. Dark mode keeps the same look on charcoal.
 */
export interface Palette {
  readonly paper: string;
  readonly card: string;
  readonly ink: string;
  readonly inkSoft: string;
  readonly rule: string;
  /** Outlines of buttons and fields. Cards use the fainter `rule`. */
  readonly line: string;
  readonly heat: string;
  readonly heatSoft: string;
  readonly light: string;
  readonly lightSoft: string;
  readonly display: string;
  readonly displaySoft: string;
  readonly power: string;
  readonly powerSoft: string;
  readonly air: string;
  readonly airSoft: string;
  readonly printer: string;
  readonly printerSoft: string;
  /** Pop accessories and the U1. */
  readonly pop: string;
  readonly ok: string;
  readonly warn: string;
  readonly danger: string;
}

export const lightColors: Palette = {
  paper: '#F7F5F0',
  card: '#FFFFFF',
  ink: '#1B1A17',
  inkSoft: '#5B574E',
  rule: '#E3DDD0',
  line: '#8F8878',
  heat: '#E4572E',
  heatSoft: '#FBE3DA',
  light: '#1F8A7D',
  lightSoft: '#D7EFEB',
  display: '#6C4AB6',
  displaySoft: '#E7E0F5',
  power: '#B07A00',
  powerSoft: '#F6EACB',
  air: '#2F6DB5',
  airSoft: '#DCE8F6',
  printer: '#2B2A27',
  printerSoft: '#E6E2D8',
  pop: '#D6336C',
  ok: '#2E7D32',
  warn: '#B26A00',
  danger: '#B3261E',
};

export const darkColors: Palette = {
  paper: '#14130F',
  card: '#1F1D19',
  ink: '#EDE8DC',
  inkSoft: '#ABA495',
  rule: '#3A362E',
  line: '#6E685B',
  heat: '#FF7A52',
  heatSoft: '#43251A',
  light: '#3FC1AE',
  lightSoft: '#173631',
  display: '#A78BFA',
  displaySoft: '#2C2343',
  power: '#E5AD34',
  powerSoft: '#3B3014',
  air: '#66A6EE',
  airSoft: '#182B41',
  printer: '#DCD6C8',
  printerSoft: '#302D27',
  pop: '#F26893',
  ok: '#62C46A',
  warn: '#E39D33',
  danger: '#F26B61',
};

type Accent = { readonly strong: string; readonly soft: string };

export type ColorScheme = 'light' | 'dark';

/** Everything that changes between light and dark. */
export interface Theme {
  readonly scheme: ColorScheme;
  readonly colors: Palette;
  /** One signal colour per job: heat, light, display, power, air, printer. */
  readonly kindColors: Readonly<Record<DeviceKind, Accent>>;
  readonly outline: { readonly borderWidth: number; readonly borderColor: string; readonly borderRadius: number };
}

function buildTheme(scheme: ColorScheme, colors: Palette): Theme {
  const heat: Accent = { strong: colors.heat, soft: colors.heatSoft };
  const light: Accent = { strong: colors.light, soft: colors.lightSoft };
  const display: Accent = { strong: colors.display, soft: colors.displaySoft };
  return {
    scheme,
    colors,
    kindColors: {
      breath: heat,
      dragonbreath: heat,
      status: light,
      popstatus: light,
      knomi: display,
      knomi3d: display,
      popknomi: display,
      touch: display,
      pwr: { strong: colors.power, soft: colors.powerSoft },
      sensepro: { strong: colors.air, soft: colors.airSoft },
      u1: { strong: colors.printer, soft: colors.printerSoft },
      unknown: { strong: colors.inkSoft, soft: colors.rule },
    },
    outline: { borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
  };
}

export const themes: Readonly<Record<ColorScheme, Theme>> = {
  light: buildTheme('light', lightColors),
  dark: buildTheme('dark', darkColors),
};

export const space = { xs: 4, sm: 8, md: 12, lg: 20, xl: 32 } as const;

export const fonts = {
  /** Readings use tabular figures so numbers don't jump as they change. */
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, SFMono-Regular, Menlo, monospace' }),
  body: Platform.select({ ios: 'System', android: 'sans-serif', default: 'system-ui, -apple-system, Segoe UI, sans-serif' }),
};
