import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { BREATH_LIMITS, isObject, normalizeHost, type Command } from '@panda-hub/core';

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

const ROOT_RULES: Readonly<Record<string, Readonly<Record<string, Rule>>>> = {
  settings: SETTINGS_RULES,
  ap: { on: oneOf(0, 1) },
};

export function parseCommands(body: unknown): readonly Command[] {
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

/** Addresses on this computer or the home network: RFC 1918 and loopback. Link-local (cloud metadata) is excluded. */
export function isLocalAddress(address: string): boolean {
  if (address === '::1') return true;
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b !== undefined && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export type Resolver = (hostname: string) => Promise<readonly string[]>;

const systemResolver: Resolver = async (hostname) => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * The bridge only connects to devices on the home network. Names are resolved first,
 * so a public name pointing at a local address (or the reverse) is judged by its address.
 */
export async function assertLocalHost(input: string, resolve: Resolver = systemResolver): Promise<string> {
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
  return host;
}
