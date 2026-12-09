/**
 * Display devices: Panda Knomi, Panda Knomi 3D, PopKnomi, plus Panda Touch.
 * Their firmware is closed and BTT describes them as monitor-only, so Panda Hub
 * reads what they report and sends nothing.
 */
import type { JsonObject } from '../envelope';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from '../common';

export type DisplayKind = 'knomi' | 'knomi3d' | 'popknomi' | 'touch';

export interface DisplayState {
  readonly kind: DisplayKind;
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

/** @deprecated use DisplayState */
export type KnomiState = DisplayState;

export function readDisplay(kind: DisplayKind, state: JsonObject): DisplayState {
  return { kind, firmware: readFirmware(state), printer: readPrinter(state), network: readNetwork(state) };
}

export function readKnomi(state: JsonObject): DisplayState {
  return readDisplay('knomi', state);
}
