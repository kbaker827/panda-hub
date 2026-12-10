/**
 * Snapmaker U1, read through Moonraker (port 7125). Read-only on purpose:
 * Panda Hub shows the printer next to its Pop accessories but never sends it commands.
 */
import { getPath, isObject, readNumber, readString, type JsonObject } from '../envelope';
import { fetchJson, type FetchLike } from '../links';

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
}

export function readU1(state: JsonObject): U1State {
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
