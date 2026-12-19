/**
 * Snapmaker U1, read through Moonraker (port 7125). Read-only on purpose:
 * Panda Hub shows the printer next to its Pop accessories but never sends it commands.
 */
import { getPath, isObject, readNumber, readString, type JsonObject } from '../envelope';
import { fetchJson, type FetchLike } from '../links';
import { deviceWebUrl } from '../webpage';

export const MOONRAKER_OBJECTS = ['webhooks', 'print_stats', 'display_status', 'virtual_sdcard', 'heater_bed', 'extruder', 'extruder1', 'extruder2', 'extruder3'];

export interface U1State {
  readonly kind: 'u1';
  /** Klipper's state: ready, startup, shutdown, error. */
  readonly klippy: string | null;
  /** print_stats.state: standby, printing, paused, complete, cancelled, error. */
  readonly printState: string | null;
  readonly filename: string | null;
  /** 0-1 */
  readonly progress: number | null;
  readonly printSeconds: number | null;
  readonly layer: { readonly current: number | null; readonly total: number | null };
  readonly bed: { readonly temp: number | null; readonly target: number | null };
  readonly nozzles: readonly { readonly name: string; readonly temp: number | null; readonly target: number | null }[];
  readonly message: string | null;
  /** Klipper's version, which names the firmware build: "2.2.0-paxx12-…" on Paxx extended firmware. */
  readonly firmware: string | null;
  /** Paxx firmware can share the printer's touchscreen. Null when the printer has no such feature. */
  readonly remoteScreen: 'on' | 'off' | null;
}

/** Paxx extended firmware (github.com/paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware)? */
export function isPaxxFirmware(version: string | null): boolean {
  return version !== null && /paxx/i.test(version);
}

/** The printer's touchscreen, as served by Paxx firmware. */
export function u1ScreenUrl(host: string): string {
  return `${deviceWebUrl(host)}screen/`;
}

/** Paxx firmware's settings page, where Remote Screen is switched on. */
export function u1FirmwareConfigUrl(host: string): string {
  return `${deviceWebUrl(host)}firmware-config/`;
}

export function readU1(state: JsonObject): U1State {
  const remoteScreen = readString(state, 'firmware.remote_screen');
  const nozzles = ['extruder', 'extruder1', 'extruder2', 'extruder3']
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => isObject(getPath(state, name)))
    // Named by extruder number, so a missing extruder doesn't shift the others' labels.
    .map(({ name, index }) => ({
      name: `Nozzle ${index + 1}`,
      temp: readNumber(state, `${name}.temperature`),
      target: readNumber(state, `${name}.target`),
    }));
  return {
    kind: 'u1',
    klippy: readString(state, 'webhooks.state'),
    printState: readString(state, 'print_stats.state'),
    filename: readString(state, 'print_stats.filename'),
    progress: readNumber(state, 'display_status.progress', 'virtual_sdcard.progress'),
    printSeconds: readNumber(state, 'print_stats.print_duration'),
    layer: { current: readNumber(state, 'print_stats.info.current_layer'), total: readNumber(state, 'print_stats.info.total_layer') },
    bed: { temp: readNumber(state, 'heater_bed.temperature'), target: readNumber(state, 'heater_bed.target') },
    nozzles,
    message: readString(state, 'display_status.message', 'webhooks.state_message'),
    firmware: readString(state, 'firmware.version'),
    remoteScreen: remoteScreen === 'on' || remoteScreen === 'off' ? remoteScreen : null,
  };
}

/**
 * Rough time left in a print, from the time spent so far and the progress.
 * Null when not printing, or too early (under 1%) for the guess to mean anything.
 */
export function estimateRemainingSeconds(state: Pick<U1State, 'printState' | 'progress' | 'printSeconds'>): number | null {
  const { printState, progress, printSeconds } = state;
  if (printState !== 'printing' && printState !== 'paused') return null;
  if (progress === null || printSeconds === null || progress < 0.01 || progress >= 1 || printSeconds <= 0) return null;
  return Math.round((printSeconds * (1 - progress)) / progress);
}

export function moonrakerBaseUrl(host: string): string {
  return /:\d+$/.test(host) ? `http://${host}` : `http://${host}:7125`;
}

export async function readU1OverHttp(fetchFn: FetchLike, host: string, timeoutMs = 4000): Promise<JsonObject> {
  const query = MOONRAKER_OBJECTS.join('&');
  const reply = await fetchJson(fetchFn, `${moonrakerBaseUrl(host)}/printer/objects/query?${query}`, timeoutMs);
  const status = getPath(reply, 'result.status');
  if (!isObject(status)) throw new Error('Moonraker did not return printer status');
  return status;
}

/** Is Paxx's screen service answering? Asks for one frame and drops it unread. */
async function checkRemoteScreen(fetchFn: FetchLike, host: string, timeoutMs: number): Promise<'on' | 'off' | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { ok, status } = await fetchFn(`${u1ScreenUrl(host)}snapshot`, { signal: controller.signal });
    if (ok || status === 401 || status === 403) return 'on'; // Asking for a sign-in: the page itself handles that.
    // The page is always there; the web server answers 502 while the service behind it is switched off.
    return status >= 502 && status <= 504 ? 'off' : null;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

const FIRMWARE_CHECK_MS = 60_000;
/** Checked more often while the screen is off, so it appears soon after it's switched on. */
const SCREEN_OFF_CHECK_MS = 10_000;

/** Reads the printer on every poll, and its firmware and screen sharing now and then. */
export function createU1Reader(fetchFn: FetchLike, host: string, now: () => number = Date.now): () => Promise<JsonObject> {
  let firmware: { version: string; remote_screen: 'on' | 'off' | null } | null = null;
  let nextCheck = 0;

  const checkFirmware = async (): Promise<void> => {
    if (now() < nextCheck) return;
    try {
      const info = await fetchJson(fetchFn, `${moonrakerBaseUrl(host)}/printer/info`, 3000);
      const version = readString(info, 'result.software_version');
      if (version !== null) {
        firmware = { version, remote_screen: isPaxxFirmware(version) ? await checkRemoteScreen(fetchFn, host, 3000) : null };
      }
    } catch {
      // Keep the last answer; the printer's own readings decide whether it's online.
    }
    nextCheck = now() + (firmware?.remote_screen === 'off' ? SCREEN_OFF_CHECK_MS : FIRMWARE_CHECK_MS);
  };

  return async () => {
    const [status] = await Promise.all([readU1OverHttp(fetchFn, host), checkFirmware()]);
    return firmware ? { ...status, firmware } : status;
  };
}
