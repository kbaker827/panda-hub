import { Platform } from 'react-native';
import type { DeviceFamily, DeviceKind } from '@panda-hub/core';

/**
 * Workshop instrument panel: warm paper, ink outlines, hard offset shadows,
 * and one signal colour per device family so a glance tells you what you're looking at.
 */
export const colors = {
  paper: '#F4F1EA',
  card: '#FFFDF8',
  ink: '#1B1A17',
  inkSoft: '#5B574E',
  rule: '#D9D3C4',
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
  /** The Pop family's band colour, so the two sections read apart at a glance. */
  pop: '#D6336C',
  popSoft: '#F9DCE6',
  ok: '#2E7D32',
  warn: '#B26A00',
  danger: '#B3261E',
} as const;

type Accent = { readonly strong: string; readonly soft: string };

const heat: Accent = { strong: colors.heat, soft: colors.heatSoft };
const light: Accent = { strong: colors.light, soft: colors.lightSoft };
const display: Accent = { strong: colors.display, soft: colors.displaySoft };

/** One signal colour per job: heat, light, display, power, air, printer. */
export const kindColors: Readonly<Record<DeviceKind, Accent>> = {
  breath: heat,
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
};

export const familyColors: Readonly<Record<DeviceFamily, Accent>> = {
  panda: { strong: colors.ink, soft: colors.rule },
  pop: { strong: colors.pop, soft: colors.popSoft },
};

export const space = { xs: 4, sm: 8, md: 12, lg: 20, xl: 32 } as const;

export const fonts = {
  /** Readings use tabular figures so numbers don't jump as they change. */
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, SFMono-Regular, Menlo, monospace' }),
  body: Platform.select({ ios: 'System', android: 'sans-serif', default: 'system-ui, -apple-system, Segoe UI, sans-serif' }),
};

export const outline = {
  borderWidth: 1.5,
  borderColor: colors.ink,
  borderRadius: 10,
} as const;

/** Hard offset shadow, the panel's signature. */
export const raised = Platform.select({
  web: { boxShadow: `4px 4px 0 ${colors.ink}` },
  default: { shadowColor: colors.ink, shadowOffset: { width: 4, height: 4 }, shadowOpacity: 1, shadowRadius: 0, elevation: 4 },
}) as object;
