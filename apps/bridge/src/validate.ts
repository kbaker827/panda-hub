import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isAllowedPort, isLocalAddress } from './network.js';

export { isLocalAddress } from './network.js';
import { BREATH_LIMITS, PWR_MAX_COUNTDOWN_SECONDS, isObject, normalizeHost, type Command, type DeviceKind } from '@panda-hub/core';

export const MAX_COMMANDS = 10;

export class ValidationError extends Error {}

type Rule = (value: unknown) => boolean;

const int = (min: number, max: number): Rule => (value) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const oneOf = (...allowed: readonly unknown[]): Rule => (value) => allowed.includes(value);
const bool: Rule = (value) => typeof value === 'boolean';
const brightnessText: Rule = (value) => typeof value === 'string' && /^\d{1,3}$/.test(value) && Number(value) <= 100;

/**
 * Every field the bridge will pass to a device, with its allowed values. The limits match
 * the command builders in @panda-hub/core, so a caller can't skip them by sending raw JSON.
 * Wi-Fi credentials, printer access codes, factory reset and OTA are deliberately absent.
 */
const SETTINGS_RULES: Readonly<Record<string, Rule>> = {
  work_on: bool,
  work_mode: oneOf(1, 2, 3),
  set_temp: int(BREATH_LIMITS.targetTemp.min, BREATH_LIMITS.targetTemp.max),
  temp: int(BREATH_LIMITS.targetTemp.min, BREATH_LIMITS.targetTemp.max),
  target_temp: int(BREATH_LIMITS.targetTemp.min, BREATH_LIMITS.targetTemp.max),
  hotbedtemp: int(BREATH_LIMITS.bedTrigger.min, BREATH_LIMITS.bedTrigger.max),
  filament_drying_mode: oneOf(1, 2, 3),
  filament_temp: int(BREATH_LIMITS.dryingTemp.min, BREATH_LIMITS.dryingTemp.max),
  filament_timer: int(BREATH_LIMITS.dryingHours.min, BREATH_LIMITS.dryingHours.max),
  isrunning: oneOf(0, 1),
  drying_running: bool,
  reset: oneOf(1),
  rgb_info_mode: oneOf(0, 1),
  rgb_info_brightness: brightnessText,
  device_wakeup: oneOf(1),
};

/** Panda PWR form fields. Factory reset (factory=1) is deliberately absent. */
const PWR_RULES: Readonly<Record<string, Rule>> = {
  power: oneOf(0, 1),
  usb: oneOf(0, 1),
  countdown_val: int(60, PWR_MAX_COUNTDOWN_SECONDS),
  countdown_ctl: oneOf(0, 1, 3),
  auto_poweroff: oneOf(0, 1),
  reset_usage: oneOf(1),
};

const ROOT_RULES: Readonly<Record<string, Readonly<Record<string, Rule>>>> = {
  settings: SETTINGS_RULES,
  ap: { on: oneOf(0, 1) },
  rgb_switch: { total_switch: oneOf(0, 1) },
  pwr: PWR_RULES,
};

const BREATH_FIELDS = ['work_on', 'work_mode', 'set_temp', 'temp', 'target_temp', 'hotbedtemp', 'filament_drying_mode', 'filament_temp', 'filament_timer', 'isrunning', 'drying_running', 'reset'];
const STATUS_FIELDS = ['rgb_info_mode', 'rgb_info_brightness', 'device_wakeup'];
const HOTSPOT = { ap: ['on'] } as const;

/**
 * Which roots and fields each kind of device accepts. Every WebSocket device may have its setup
 * hotspot turned off; beyond that, monitor-only devices take nothing.
 */
const KIND_FIELDS: Readonly<Partial<Record<DeviceKind, Readonly<Record<string, readonly string[]>>>>> = {
  breath: { ...HOTSPOT, settings: BREATH_FIELDS },
  status: { ...HOTSPOT, settings: STATUS_FIELDS },
  popstatus: { ...HOTSPOT, settings: STATUS_FIELDS, rgb_switch: ['total_switch'] },
  pwr: { pwr: Object.keys(PWR_RULES) },
  knomi: HOTSPOT,
  knomi3d: HOTSPOT,
  popknomi: HOTSPOT,
  unknown: HOTSPOT,
};

function fieldFits(kind: DeviceKind | undefined, root: string, field: string): boolean {
  if (kind === undefined) return true;
  return KIND_FIELDS[kind]?.[root]?.includes(field) ?? false;
}

export function parseCommands(body: unknown, kind?: DeviceKind): readonly Command[] {
  if (!isObject(body) || !Array.isArray(body.commands)) {
    throw new ValidationError('Send {"commands": [...]}');
  }
  const commands: unknown[] = body.commands;
  if (commands.length === 0 || commands.length > MAX_COMMANDS) {
    throw new ValidationError(`Send between 1 and ${MAX_COMMANDS} commands`);
  }
  return commands.map((command, index) => {
    const where = `Command ${index + 1}`;
    if (!isObject(command) || Object.keys(command).length === 0) throw new ValidationError(`${where} must be a non-empty object`);
    for (const [root, fields] of Object.entries(command)) {
      const rules = ROOT_RULES[root];
      if (!rules) throw new ValidationError(`${where}: "${root}" can't be changed through the bridge`);
      if (!isObject(fields) || Object.keys(fields).length === 0) throw new ValidationError(`${where}: "${root}" must be a non-empty object`);
      for (const [field, value] of Object.entries(fields)) {
        const rule = rules[field];
        if (!rule) throw new ValidationError(`${where}: ${root}.${field} can't be changed through the bridge`);
        if (!fieldFits(kind, root, field)) throw new ValidationError(`${where}: ${root}.${field} isn't a command this device understands`);
        if (!rule(value)) throw new ValidationError(`${where}: ${root}.${field} has a value outside its allowed range`);
      }
    }
    return command;
  });
}

export function parseHost(body: unknown): string {
  if (!isObject(body) || typeof body.host !== 'string' || body.host.trim() === '') {
    throw new ValidationError('Send {"host": "<ip or hostname>"}');
  }
  return body.host;
}

/** {"name": "Shop heater"} renames a device; {"name": null} or "" goes back to the device's own name. */
export function parseLabel(body: unknown): string | null {
  if (!isObject(body) || !('name' in body) || (body.name !== null && typeof body.name !== 'string')) {
    throw new ValidationError('Send {"name": "<new name>"} or {"name": null}');
  }
  return body.name as string | null;
}

export type Resolver = (hostname: string) => Promise<readonly string[]>;

const systemResolver: Resolver = async (hostname) => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * The bridge only connects to devices on the home network. Names are resolved first,
 * so a public name pointing at a local address (or the reverse) is judged by its address.
 */
export type PortPolicy = (port: number | null, address: string) => boolean;

export async function assertLocalHost(input: string, resolve: Resolver = systemResolver, allowPort: PortPolicy = isAllowedPort): Promise<string> {
  let host: string;
  try {
    host = normalizeHost(input);
  } catch (error) {
    throw new ValidationError((error as Error).message);
  }
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  let addresses: readonly string[];
  try {
    addresses = isIP(name) ? [name] : await resolve(name);
  } catch {
    throw new ValidationError(`Couldn't find ${name} on your network`);
  }
  if (addresses.length === 0 || !addresses.every(isLocalAddress)) {
    throw new ValidationError(`${name} isn't on your home network, so the bridge won't connect to it`);
  }
  const port = host.match(/:(\d+)$/)?.[1];
  if (!addresses.every((address) => allowPort(port === undefined ? null : Number(port), address))) {
    throw new ValidationError(`Port ${port} isn't one BIQU devices use (80, 7125 for a U1, 1883 for a Sense Pro)`);
  }
  return host;
}
