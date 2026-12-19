import { getPath, isObject, readString, type JsonObject } from './envelope';
import { readBreath, type BreathState } from './devices/breath';
import { readDragonBreath, type DragonBreathState } from './devices/dragonbreath';
import { readStatus, type StatusState } from './devices/status';
import { readDisplay, type DisplayState } from './devices/knomi';
import { readPwr, type PwrState } from './devices/pwr';
import { readSensePro, type SenseProState } from './devices/sensepro';
import { readPopStatus, type PopStatusState } from './devices/popstatus';
import { readU1, type U1State } from './devices/u1';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from './common';
import { catalogEntry, kindFromName, type DeviceKind } from './catalog';

export { DEFAULT_HOSTNAMES, DEVICE_LABELS, kindFromName, type DeviceKind } from './catalog';

const BREATH_KEYS = ['warehouse_temper', 'cal_warehouse_temp', 'work_mode', 'filament_drying_mode', 'cal_ptc_temp'];
const STATUS_KEYS = ['rgb_info_mode', 'rgb_info_brightness', 'list2'];

function hasAnySetting(state: JsonObject, keys: readonly string[]): boolean {
  const settings = getPath(state, 'settings');
  return isObject(settings) && keys.some((key) => key in settings);
}

/**
 * The device's own names: hostname, hotspot name and firmware build name, then the address it was found at.
 * Only WebSocket kinds count: a snapshot came over the WebSocket, so a name that suggests a PWR or a U1 is a coincidence.
 */
function nameKind(state: JsonObject, hostHint: string): DeviceKind {
  const names = [readString(state, 'sta.hostname'), readString(state, 'ap.ssid'), readFirmware(state), hostHint];
  for (const name of names) {
    if (name) {
      const kind = kindFromName(name);
      if (kind !== 'unknown' && catalogEntry(kind).transport === 'ws') return kind;
    }
  }
  return 'unknown';
}

/**
 * Work out which WebSocket device sent a snapshot. Field names are the strongest signal;
 * names are the fallback. PopStatus runs Panda Status firmware, so a Status-shaped
 * snapshot is a PopStatus when its names say so.
 */
export function identifyKind(state: JsonObject, hostHint = ''): DeviceKind {
  if (hasAnySetting(state, BREATH_KEYS)) return 'breath';
  const named = nameKind(state, hostHint);
  if (hasAnySetting(state, STATUS_KEYS) || isObject(getPath(state, 'led')) || isObject(getPath(state, 'rgb_switch'))) {
    return named === 'popstatus' ? 'popstatus' : 'status';
  }
  return named;
}

/**
 * A stable id that survives DHCP address changes. The access-point name carries the
 * device's MAC (e.g. Panda_Breath_A1B2C3D4E5F6), or for Panda PWR a six-letter code
 * (PandaPWR_ABCDEF); without either, fall back to the host.
 */
export function deriveDeviceId(state: JsonObject, host: string): string {
  const ssid = readString(state, 'ap.ssid', 'info.ap_ssid', 'info.ssid');
  const mac = ssid?.match(/([0-9a-f]{12})$/i)?.[1];
  if (mac) return mac.toLowerCase();
  const pwr = ssid?.match(/^pandapwr_([a-z0-9]{6})$/i)?.[1];
  if (pwr) return `pwr-${pwr.toLowerCase()}`;
  // DragonBreath names itself, e.g. dragonbreath-a1b2c3.
  const own = readString(state, 'device_id');
  if (own && /^dragonbreath-[0-9a-z]+$/i.test(own)) return own.toLowerCase();
  return `host-${host.toLowerCase()}`;
}

export interface UnknownState {
  readonly kind: 'unknown';
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

export type DeviceState =
  | BreathState
  | DragonBreathState
  | StatusState
  | PopStatusState
  | DisplayState
  | PwrState
  | SenseProState
  | U1State
  | UnknownState;

export function readDevice(kind: DeviceKind, state: JsonObject): DeviceState {
  switch (kind) {
    case 'breath':
      return readBreath(state);
    case 'dragonbreath':
      return readDragonBreath(state);
    case 'status':
      return readStatus(state);
    case 'popstatus':
      return readPopStatus(state);
    case 'knomi':
    case 'knomi3d':
    case 'popknomi':
    case 'touch':
      return readDisplay(kind, state);
    case 'pwr':
      return readPwr(state);
    case 'sensepro':
      return readSensePro(state);
    case 'u1':
      return readU1(state);
    default:
      return { kind: 'unknown', firmware: readFirmware(state), printer: readPrinter(state), network: readNetwork(state) };
  }
}

/** A friendly name: the bound printer's name if there is one, else the product name. */
export function displayName(kind: DeviceKind, state: JsonObject): string {
  const label = catalogEntry(kind).label;
  const printer = readString(state, 'printer.name', 'settings.printer_name');
  return printer ? `${printer} · ${label}` : label;
}
