/**
 * Every device Panda Hub knows, grouped into the two product families.
 * `transport` says how to talk to it; `source` says how sure we are of the protocol.
 */

export type DeviceKind =
  | 'breath'
  | 'dragonbreath'
  | 'status'
  | 'knomi'
  | 'knomi3d'
  | 'pwr'
  | 'touch'
  | 'sensepro'
  | 'popstatus'
  | 'popknomi'
  | 'u1'
  | 'unknown';

/** Panda accessories pair with Bambu Lab printers; Pop accessories with the Snapmaker U1. */
export type DeviceFamily = 'panda' | 'pop';

/**
 * ws: JSON over ws://host/ws (port 80).
 * pwr: Panda PWR HTTP API (GET /update_ele_data, POST /set).
 * mqtt: the device runs an MQTT broker on port 1883 and publishes readings.
 * moonraker: Klipper's Moonraker HTTP API on port 7125.
 * dragonbreath: DragonBreath's HTTP API (GET /api/v2/state).
 * web: a web page only; Panda Hub checks it's reachable and links to it.
 */
export type Transport = 'ws' | 'pwr' | 'mqtt' | 'moonraker' | 'dragonbreath' | 'web';

/** documented: a published or open-source client exists. assumed: inferred from sibling devices, unconfirmed. */
export type ProtocolSource = 'documented' | 'assumed';

export interface CatalogEntry {
  readonly kind: DeviceKind;
  readonly label: string;
  readonly family: DeviceFamily;
  readonly transport: Transport;
  readonly source: ProtocolSource;
  /** Does Panda Hub offer controls, or only show the device? */
  readonly controllable: boolean;
  readonly summary: string;
  /** Names the device answers to out of the box (mDNS). */
  readonly hostnames: readonly string[];
  /** Words in its hostname or setup-hotspot name that identify it, compared without spaces, dashes or underscores. */
  readonly nameHints: readonly string[];
}

export const CATALOG: readonly CatalogEntry[] = [
  {
    kind: 'breath', label: 'Panda Breath', family: 'panda', transport: 'ws', source: 'documented', controllable: true,
    summary: 'Chamber heater and air filter', hostnames: ['PandaBreath.local'], nameHints: ['pandabreath', 'breath'],
  },
  {
    kind: 'dragonbreath', label: 'DragonBreath', family: 'panda', transport: 'dragonbreath', source: 'documented', controllable: false,
    summary: 'Panda Breath with DragonBreath firmware', hostnames: ['DragonBreath.local'], nameHints: ['dragonbreath'],
  },
  {
    kind: 'status', label: 'Panda Status', family: 'panda', transport: 'ws', source: 'documented', controllable: true,
    summary: 'Print progress light bar', hostnames: ['PandaStatus.local'], nameHints: ['pandastatus', 'pandaaura'],
  },
  {
    kind: 'knomi3d', label: 'Panda Knomi 3D', family: 'panda', transport: 'ws', source: 'assumed', controllable: false,
    summary: 'Animated status display, A1 series', hostnames: ['PandaKnomi3D.local'], nameHints: ['pandaknomi3d', 'knomi3d'],
  },
  {
    kind: 'knomi', label: 'Panda Knomi', family: 'panda', transport: 'ws', source: 'assumed', controllable: false,
    summary: 'Animated status display', hostnames: ['PandaKnomi.local'], nameHints: ['pandaknomi'],
  },
  {
    kind: 'pwr', label: 'Panda PWR', family: 'panda', transport: 'pwr', source: 'documented', controllable: true,
    summary: 'Smart power switch with energy metering', hostnames: [], nameHints: ['pandapwr'],
  },
  {
    kind: 'sensepro', label: 'Panda Sense Pro', family: 'panda', transport: 'mqtt', source: 'documented', controllable: false,
    summary: '8-in-1 air quality monitor', hostnames: [], nameHints: ['pandasensepro', 'sensepro'],
  },
  {
    kind: 'touch', label: 'Panda Touch', family: 'panda', transport: 'web', source: 'documented', controllable: false,
    summary: '5" touchscreen for Bambu Lab printers', hostnames: [], nameHints: ['pandatouch'],
  },
  {
    kind: 'popstatus', label: 'PopStatus', family: 'pop', transport: 'ws', source: 'assumed', controllable: true,
    summary: 'Print progress light bar for the U1', hostnames: ['PopStatus.local'], nameHints: ['popstatus', 'u1status'],
  },
  {
    kind: 'popknomi', label: 'PopKnomi', family: 'pop', transport: 'ws', source: 'assumed', controllable: false,
    summary: 'Animated status display for the U1', hostnames: ['PopKnomi.local'], nameHints: ['popknomi'],
  },
  {
    kind: 'u1', label: 'Snapmaker U1', family: 'pop', transport: 'moonraker', source: 'documented', controllable: false,
    summary: 'The printer itself', hostnames: [], nameHints: ['snapmaker', 'u1'],
  },
];

const UNKNOWN: CatalogEntry = {
  kind: 'unknown', label: 'Panda device', family: 'panda', transport: 'ws', source: 'assumed', controllable: false,
  summary: 'A BIQU device Panda Hub does not know yet', hostnames: [], nameHints: [],
};

const BY_KIND: ReadonlyMap<DeviceKind, CatalogEntry> = new Map([...CATALOG, UNKNOWN].map((entry) => [entry.kind, entry]));

export function catalogEntry(kind: DeviceKind): CatalogEntry {
  return BY_KIND.get(kind) ?? UNKNOWN;
}

export const DEVICE_KINDS: readonly DeviceKind[] = [...CATALOG.map((entry) => entry.kind), 'unknown'];

export const DEVICE_LABELS: Readonly<Record<DeviceKind, string>> = Object.fromEntries(
  [...CATALOG, UNKNOWN].map((entry) => [entry.kind, entry.label]),
) as Record<DeviceKind, string>;

export const FAMILY_LABELS: Readonly<Record<DeviceFamily, { readonly title: string; readonly subtitle: string }>> = {
  panda: { title: 'Panda', subtitle: 'For Bambu Lab printers' },
  pop: { title: 'Pop · U1', subtitle: 'For the Snapmaker U1' },
};

/**
 * The heading to list a kind of device under, given every kind the user has. DragonBreath works with Klipper printers too,
 * so with a U1 and nothing that pairs with a Bambu Lab printer, it belongs with the U1.
 */
export function familyAmong(kind: DeviceKind, owned: readonly DeviceKind[]): DeviceFamily {
  if (kind === 'dragonbreath' && owned.includes('u1')) {
    const hasBambuGear = owned.some((other) => other !== 'dragonbreath' && other !== 'unknown' && catalogEntry(other).family === 'panda');
    if (!hasBambuGear) return 'pop';
  }
  return catalogEntry(kind).family;
}

/** Hostnames to try before scanning the whole network. */
export const DEFAULT_HOSTNAMES: readonly string[] = CATALOG.flatMap((entry) => entry.hostnames);

/** Default port per transport, used when the address has none. */
export const DEFAULT_PORTS: Readonly<Record<Transport, number>> = { ws: 80, pwr: 80, web: 80, dragonbreath: 80, mqtt: 1883, moonraker: 7125 };

/** Match a hostname or setup-hotspot name against the catalog. Longest hint wins, so "knomi3d" beats "knomi". */
export function kindFromName(name: string): DeviceKind {
  const text = name.toLowerCase().replace(/[\s_.-]/g, '');
  let best: { kind: DeviceKind; length: number } | null = null;
  for (const entry of CATALOG) {
    for (const hint of entry.nameHints) {
      if (text.includes(hint) && (!best || hint.length > best.length)) best = { kind: entry.kind, length: hint.length };
    }
  }
  return best?.kind ?? 'unknown';
}
