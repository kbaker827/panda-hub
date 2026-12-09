/**
 * PopStatus: the Snapmaker U1 light bar. It runs the Panda Status firmware family
 * (portal at ws://<ip>/ws). Its stock web page switches the bar with
 * {"rgb_switch": {"total_switch": 0|1}} (from Javimega999/popstatus-u1-custom-firmware).
 * Brightness is assumed to work as on Panda Status and is unconfirmed.
 */
import { readBoolean, type Command, type JsonObject } from '../envelope';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from '../common';
import { readStatus, statusCommands, type LightEffect } from './status';

export interface PopStatusState {
  readonly kind: 'popstatus';
  readonly lightOn: boolean | null;
  readonly brightness: number | null;
  readonly effect: LightEffect | null;
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

export function readPopStatus(state: JsonObject): PopStatusState {
  const status = readStatus(state);
  return {
    kind: 'popstatus',
    lightOn: readBoolean(state, 'rgb_switch.total_switch', 'settings.total_switch'),
    brightness: status.idleBrightness,
    effect: status.effect,
    firmware: readFirmware(state),
    printer: readPrinter(state),
    network: readNetwork(state),
  };
}

export const popStatusCommands = {
  light(on: boolean): readonly Command[] {
    return [{ rgb_switch: { total_switch: on ? 1 : 0 } }];
  },
  setBrightness: statusCommands.setIdleLight,
  setEffect: statusCommands.setEffect,
} as const;
