/**
 * Panda PWR: smart power switch with a USB port and energy metering.
 * Protocol taken from the MIT-licensed 62fixolab/HA-Panda-PWR Home Assistant integration.
 * State: GET /update_ele_data and GET /get_state. Commands: POST /set with a form body (power=1&usb=0).
 */
import { assertIntegerInRange, isObject, readNumber, readString, type Command, type JsonObject } from '../envelope';
import { fetchJson, fetchText, type FetchLike } from '../links';

export const PWR_MAX_COUNTDOWN_SECONDS = 86_400;

export type CountdownState = 'stopped' | 'running' | 'paused' | 'paused-by-touch' | 'unknown';

export interface PwrState {
  readonly kind: 'pwr';
  readonly powerOn: boolean | null;
  readonly usbOn: boolean | null;
  readonly watts: number | null;
  readonly volts: number | null;
  readonly amps: number | null;
  /** Energy used since the last reset, kWh. */
  readonly energyKwh: number | null;
  readonly countdown: { readonly state: CountdownState; readonly seconds: number | null; readonly autoPowerOff: boolean | null };
  readonly firmware: string | null;
  readonly network: { readonly ip: string | null; readonly accessPointSsid: string | null };
}

function onOff(value: number | null): boolean | null {
  return value === null ? null : value === 1;
}

function countdownState(value: number | null): CountdownState {
  switch (value) {
    case 0:
      return 'stopped';
    case 1:
      return 'running';
    case 2:
      return 'paused-by-touch';
    case 3:
      return 'paused';
    default:
      return 'unknown';
  }
}

export function readPwr(state: JsonObject): PwrState {
  return {
    kind: 'pwr',
    powerOn: onOff(readNumber(state, 'ele.power_state')),
    usbOn: onOff(readNumber(state, 'ele.usb_state')),
    watts: readNumber(state, 'ele.power'),
    volts: readNumber(state, 'ele.voltage'),
    amps: readNumber(state, 'ele.current'),
    energyKwh: readNumber(state, 'ele.ele'),
    countdown: {
      state: countdownState(readNumber(state, 'ele.countdown_state')),
      seconds: readNumber(state, 'ele.countdown'),
      autoPowerOff: onOff(readNumber(state, 'ele.auto_poweroff')),
    },
    firmware: readString(state, 'info.fw_version', 'info.version', 'info.firmware'),
    network: { ip: readString(state, 'info.sta_ip', 'info.ip'), accessPointSsid: readString(state, 'info.ap_ssid', 'info.ssid') },
  };
}

/** Commands are {"pwr": {...}} so the bridge can check them like every other device. */
export const pwrCommands = {
  power(on: boolean): readonly Command[] {
    return [{ pwr: { power: on ? 1 : 0 } }];
  },
  usb(on: boolean): readonly Command[] {
    return [{ pwr: { usb: on ? 1 : 0 } }];
  },
  /** Start the shutdown timer the way the official web page does. */
  startCountdown(seconds: number): readonly Command[] {
    assertIntegerInRange('Shutdown timer (seconds)', seconds, 60, PWR_MAX_COUNTDOWN_SECONDS);
    return [{ pwr: { countdown_val: seconds, countdown_ctl: 1, auto_poweroff: 1 } }];
  },
  pauseCountdown(): readonly Command[] {
    return [{ pwr: { countdown_ctl: 3, auto_poweroff: 1 } }];
  },
  resumeCountdown(): readonly Command[] {
    return [{ pwr: { countdown_ctl: 1, auto_poweroff: 1 } }];
  },
  stopCountdown(): readonly Command[] {
    return [{ pwr: { countdown_ctl: 0, auto_poweroff: 0 } }];
  },
  resetEnergy(): readonly Command[] {
    return [{ pwr: { reset_usage: 1 } }];
  },
} as const;

/** The only /get_state fields Panda Hub keeps. The reply also holds the hotspot password, which must never be stored or shown. */
export const PWR_INFO_FIELDS = ['fw_version', 'version', 'firmware', 'sta_ip', 'ip', 'ap_ssid', 'ssid'] as const;

function keepKnownFields(info: JsonObject): JsonObject {
  return Object.fromEntries(
    PWR_INFO_FIELDS.filter((key) => typeof info[key] === 'string' || typeof info[key] === 'number').map((key) => [key, info[key]]),
  );
}

export function pwrBaseUrl(host: string): string {
  return `http://${host}`;
}

export async function readPwrOverHttp(fetchFn: FetchLike, host: string, timeoutMs = 4000): Promise<JsonObject> {
  const base = pwrBaseUrl(host);
  // One request at a time: the PWR's small Wi-Fi chip answers slowly under parallel load.
  const ele = await fetchJson(fetchFn, `${base}/update_ele_data`, timeoutMs);
  const info = await fetchJson(fetchFn, `${base}/get_state`, timeoutMs);
  return { ele, info: keepKnownFields(info) };
}

export async function writePwrOverHttp(fetchFn: FetchLike, host: string, commands: readonly Command[], timeoutMs = 4000): Promise<void> {
  for (const command of commands) {
    const fields = isObject(command.pwr) ? command.pwr : null;
    if (!fields) throw new Error('Panda PWR commands look like {"pwr": {"power": 1}}');
    const body = Object.entries(fields)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&');
    await fetchText(fetchFn, `${pwrBaseUrl(host)}/set`, timeoutMs, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  }
}
