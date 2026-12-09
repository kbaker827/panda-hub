import { readBoolean, readString, type JsonObject } from './envelope';

/** The Bambu Lab printer a Panda accessory is bound to, if any. */
export interface BoundPrinter {
  readonly name: string | null;
  readonly serial: string | null;
  readonly ip: string | null;
  readonly state: string | null;
}

export interface NetworkInfo {
  readonly ip: string | null;
  readonly hostname: string | null;
  readonly wifiState: string | null;
  readonly accessPointOn: boolean | null;
  readonly accessPointSsid: string | null;
}

export function readPrinter(state: JsonObject): BoundPrinter | null {
  const printer: BoundPrinter = {
    name: readString(state, 'printer.name', 'settings.printer_name'),
    serial: readString(state, 'printer.sn', 'settings.printer_sn'),
    ip: readString(state, 'printer.ip', 'settings.printer_ip'),
    state: readString(state, 'printer.state'),
  };
  return Object.values(printer).some((value) => value !== null) ? printer : null;
}

export function readNetwork(state: JsonObject): NetworkInfo {
  return {
    ip: readString(state, 'sta.ip'),
    hostname: readString(state, 'sta.hostname'),
    wifiState: readString(state, 'sta.state'),
    accessPointOn: readBoolean(state, 'ap.on'),
    accessPointSsid: readString(state, 'ap.ssid'),
  };
}

export function readFirmware(state: JsonObject): string | null {
  return readString(state, 'settings.fw_version', 'settings.firmware', 'sta.fw_version');
}

/** Commands every Panda device shares. Each builder returns the messages to send, in order. */
export const commonCommands = {
  setAccessPoint(on: boolean) {
    return [{ ap: { on: on ? 1 : 0 } }] as const;
  },
} as const;
