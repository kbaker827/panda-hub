import { getPath, isObject, readString, type JsonObject } from './envelope';
import { readBreath, type BreathState } from './devices/breath';
import { readStatus, type StatusState } from './devices/status';
import { readKnomi, type KnomiState } from './devices/knomi';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from './common';

export type DeviceKind = 'breath' | 'status' | 'knomi' | 'unknown';

export const DEVICE_LABELS: Readonly<Record<DeviceKind, string>> = {
  breath: 'Panda Breath',
  status: 'Panda Status',
  knomi: 'Panda Knomi',
  unknown: 'Panda device',
};

/** Hostnames the devices use out of the box. Resolving them finds a device without scanning. */
export const DEFAULT_HOSTNAMES: readonly string[] = [
  'PandaBreath.local',
  'PandaStatus.local',
  'PandaKnomi.local',
];

const BREATH_KEYS = ['warehouse_temper', 'cal_warehouse_temp', 'work_mode', 'filament_drying_mode', 'cal_ptc_temp'];
const STATUS_KEYS = ['rgb_info_mode', 'rgb_info_brightness', 'list2'];

function hasAnySetting(state: JsonObject, keys: readonly string[]): boolean {
  const settings = getPath(state, 'settings');
  return isObject(settings) && keys.some((key) => key in settings);
}

function kindFromName(name: string): DeviceKind {
  const text = name.toLowerCase().replace(/[\s_-]/g, '');
  if (text.includes('breath')) return 'breath';
  if (text.includes('knomi')) return 'knomi';
  if (text.includes('status') || text.includes('aura')) return 'status';
  return 'unknown';
}

/**
 * Work out which device sent a snapshot. Field names are the strongest signal;
 * the hostname and access-point name are the fallback.
 */
export function identifyKind(state: JsonObject, hostHint = ''): DeviceKind {
  if (hasAnySetting(state, BREATH_KEYS)) return 'breath';
  if (hasAnySetting(state, STATUS_KEYS) || isObject(getPath(state, 'led'))) return 'status';
  const names = [readString(state, 'sta.hostname'), readString(state, 'ap.ssid'), hostHint];
  for (const name of names) {
    if (name) {
      const kind = kindFromName(name);
      if (kind !== 'unknown') return kind;
    }
  }
  return 'unknown';
}

/**
 * A stable id that survives DHCP address changes. The access-point name carries the
 * device's MAC (e.g. Panda_Breath_A1B2C3D4E5F6); without it, fall back to the host.
 */
export function deriveDeviceId(state: JsonObject, host: string): string {
  const ssid = readString(state, 'ap.ssid');
  const mac = ssid?.match(/([0-9a-f]{12})$/i)?.[1];
  if (mac) return mac.toLowerCase();
  return `host-${host.toLowerCase()}`;
}

export interface UnknownState {
  readonly kind: 'unknown';
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

export type DeviceState = BreathState | StatusState | KnomiState | UnknownState;

export function readDevice(kind: DeviceKind, state: JsonObject): DeviceState {
  switch (kind) {
    case 'breath':
      return readBreath(state);
    case 'status':
      return readStatus(state);
    case 'knomi':
      return readKnomi(state);
    default:
      return { kind: 'unknown', firmware: readFirmware(state), printer: readPrinter(state), network: readNetwork(state) };
  }
}

/** A friendly name: the bound printer's name if there is one, else the product name. */
export function displayName(kind: DeviceKind, state: JsonObject): string {
  const printer = readString(state, 'printer.name', 'settings.printer_name');
  return printer ? `${printer} · ${DEVICE_LABELS[kind]}` : DEVICE_LABELS[kind];
}
