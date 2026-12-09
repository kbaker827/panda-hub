/**
 * Panda Knomi: round display that mirrors the printer's state.
 * Its firmware is closed and its API is undocumented. BTT describes it as monitor-only,
 * so this adapter reads what the device reports and sends nothing.
 */
import type { JsonObject } from '../envelope';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from '../common';

export interface KnomiState {
  readonly kind: 'knomi';
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

export function readKnomi(state: JsonObject): KnomiState {
  return {
    kind: 'knomi',
    firmware: readFirmware(state),
    printer: readPrinter(state),
    network: readNetwork(state),
  };
}
