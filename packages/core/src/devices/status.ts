/**
 * Panda Status: RGB light bar that shows printer progress.
 * Protocol taken from the MIT-licensed ping-localhost/panda-status Home Assistant integration.
 */
import { getPath, isObject, readNumber, assertIntegerInRange, type Command, type JsonObject } from '../envelope';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from '../common';

export const LightEffect = {
  Music: 0,
  H2D: 1,
} as const;
export type LightEffect = (typeof LightEffect)[keyof typeof LightEffect];

export interface StatusState {
  readonly kind: 'status';
  /** Idle light brightness, 0-100. 0 means off. */
  readonly idleBrightness: number | null;
  readonly effect: LightEffect | null;
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

function clampBrightness(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)));
}

function idleBrightness(state: JsonObject): number | null {
  const list = getPath(state, 'settings.list2');
  if (Array.isArray(list) && list.length > 1) {
    const light: unknown = list[1];
    // Panda Hub sends brightness as a string, and firmware may echo it back that way.
    const level = isObject(light) ? readNumber(light, 'brightness') : null;
    if (level !== null) return clampBrightness(level);
  }
  const fallback = readNumber(state, 'led.brightness');
  return fallback === null ? null : clampBrightness(fallback);
}

export function readStatus(state: JsonObject): StatusState {
  const effect = readNumber(state, 'settings.current_mode');
  return {
    kind: 'status',
    idleBrightness: idleBrightness(state),
    effect: effect === 0 || effect === 1 ? effect : null,
    firmware: readFirmware(state),
    printer: readPrinter(state),
    network: readNetwork(state),
  };
}

export const statusCommands = {
  /** 0 turns the idle light off; 1-100 switches to idle-light mode at that brightness. */
  setIdleLight(brightness: number): readonly Command[] {
    assertIntegerInRange('Brightness', brightness, 0, 100);
    const level = { settings: { rgb_info_brightness: String(brightness), device_wakeup: 1 } };
    if (brightness === 0) return [level];
    return [{ settings: { rgb_info_mode: 1, device_wakeup: 1 } }, level];
  },

  setEffect(effect: LightEffect): readonly Command[] {
    if (effect !== 0 && effect !== 1) throw new RangeError(`Unknown light effect ${String(effect)}`);
    return [{ settings: { rgb_info_mode: effect } }];
  },
} as const;
