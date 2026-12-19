/**
 * DragonBreath: open-source replacement firmware for the Panda Breath (github.com/plastikman/DragonBreath).
 * It has an HTTP API instead of BIQU's WebSocket. Read-only on purpose: its heater is controlled from its own web page.
 */
import { getPath, isObject, readBoolean, readNumber, readString, type JsonObject } from '../envelope';
import { fetchJson, type FetchLike } from '../links';

export interface DragonBreathState {
  readonly kind: 'dragonbreath';
  readonly firmware: string | null;
  /** off, auto, drying and so on, as the firmware names it. */
  readonly mode: string | null;
  readonly chamberTemp: number | null;
  readonly heaterTemp: number | null;
  /** Null when no target is set. */
  readonly targetTemp: number | null;
  readonly heating: boolean | null;
  readonly fanPercent: number | null;
  readonly drying: { readonly running: boolean | null; readonly remainingSeconds: number | null };
  /** The firmware has shut the heater down after a fault, and stays that way until someone clears it. */
  readonly faulted: boolean;
  readonly faultReason: string | null;
}

/** A sensor that isn't "ok" may still report a number; don't show it as a temperature. */
function readSensor(state: JsonObject, name: string): number | null {
  const status = readString(state, `sensors.${name}.status`);
  return status === null || status === 'ok' ? readNumber(state, `sensors.${name}.temperature_c`) : null;
}

export function readDragonBreath(state: JsonObject): DragonBreathState {
  const target = readNumber(state, 'target.effective_c');
  return {
    kind: 'dragonbreath',
    firmware: readString(state, 'firmware'),
    mode: readString(state, 'mode'),
    chamberTemp: readSensor(state, 'chamber'),
    heaterTemp: readSensor(state, 'ptc'),
    targetTemp: target !== null && target > 0 ? target : null,
    heating: readBoolean(state, 'heater.output'),
    fanPercent: readNumber(state, 'fan.effective_percent'),
    drying: { running: readBoolean(state, 'drying.active'), remainingSeconds: readNumber(state, 'drying.remaining_seconds') },
    faulted: readBoolean(state, 'safety.fault_latched') === true,
    faultReason: readString(state, 'safety.reason'),
  };
}

export async function readDragonBreathOverHttp(fetchFn: FetchLike, host: string, timeoutMs = 4000): Promise<JsonObject> {
  const state = await fetchJson(fetchFn, `http://${host}/api/v2/state`, timeoutMs);
  if (!isObject(getPath(state, 'sensors'))) throw new Error('DragonBreath did not return its readings');
  return state;
}
