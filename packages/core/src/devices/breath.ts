/**
 * Panda Breath: chamber heater and air filter.
 * Protocol: community reverse-engineered, see docs/protocol.md.
 */
import { readBoolean, readNumber, assertIntegerInRange, type Command, type JsonObject } from '../envelope';
import { readFirmware, readNetwork, readPrinter, type BoundPrinter, type NetworkInfo } from '../common';

export const BreathMode = {
  Auto: 1,
  AlwaysOn: 2,
  FilamentDrying: 3,
} as const;
export type BreathMode = (typeof BreathMode)[keyof typeof BreathMode];

export const DryingPreset = {
  PLA: 1,
  PETG: 2,
  Custom: 3,
} as const;
export type DryingPreset = (typeof DryingPreset)[keyof typeof DryingPreset];

export const BREATH_LIMITS = {
  targetTemp: { min: 0, max: 60 },
  dryingTemp: { min: 40, max: 60 },
  /** The device stops drying after 12 h no matter what it was told. */
  dryingHours: { min: 1, max: 12 },
  bedTrigger: { min: 0, max: 120 },
} as const;

export type SensorHealth = 'ok' | 'open' | 'short' | 'unknown';

export interface BreathState {
  readonly kind: 'breath';
  readonly on: boolean | null;
  readonly mode: BreathMode | null;
  readonly chamberTemp: number | null;
  readonly heaterTemp: number | null;
  readonly targetTemp: number | null;
  readonly bedTrigger: number | null;
  readonly drying: {
    readonly running: boolean | null;
    readonly preset: DryingPreset | null;
    readonly remainingSeconds: number | null;
  };
  readonly heaterSensor: SensorHealth;
  readonly firmware: string | null;
  readonly printer: BoundPrinter | null;
  readonly network: NetworkInfo;
}

function asMode(value: number | null): BreathMode | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

function asPreset(value: number | null): DryingPreset | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

function asSensorHealth(value: number | null): SensorHealth {
  if (value === 0) return 'ok';
  if (value === 1) return 'open';
  if (value === 2) return 'short';
  return 'unknown';
}

function remainingSeconds(state: JsonObject): number | null {
  const seconds = readNumber(state, 'settings.remaining_seconds');
  if (seconds !== null) return seconds;
  const minutes = readNumber(state, 'settings.drying_remaining_min');
  return minutes === null ? null : minutes * 60;
}

export function readBreath(state: JsonObject): BreathState {
  return {
    kind: 'breath',
    on: readBoolean(state, 'settings.work_on'),
    mode: asMode(readNumber(state, 'settings.work_mode')),
    chamberTemp: readNumber(state, 'settings.cal_warehouse_temp', 'settings.chamber_temp', 'settings.warehouse_temper'),
    heaterTemp: readNumber(state, 'settings.cal_ptc_temp'),
    targetTemp: readNumber(state, 'settings.target_temp', 'settings.temp', 'settings.set_temp'),
    bedTrigger: readNumber(state, 'settings.hotbedtemp'),
    drying: {
      running: readBoolean(state, 'settings.drying_running', 'settings.isrunning'),
      preset: asPreset(readNumber(state, 'settings.filament_drying_mode')),
      remainingSeconds: remainingSeconds(state),
    },
    heaterSensor: asSensorHealth(readNumber(state, 'settings.ptc_sensor_status')),
    firmware: readFirmware(state),
    printer: readPrinter(state),
    network: readNetwork(state),
  };
}

export interface StartDryingOptions {
  readonly preset: DryingPreset;
  readonly temp: number;
  readonly hours: number;
}

/**
 * Command builders. Firmware v1.0.4 renamed several fields; each command sends the
 * old and new name together so it works on both.
 */
export const breathCommands = {
  power(on: boolean): readonly Command[] {
    return [{ settings: { work_on: on } }];
  },

  setMode(mode: BreathMode): readonly Command[] {
    if (asMode(mode) === null) throw new RangeError(`Unknown Panda Breath mode ${String(mode)}`);
    return [{ settings: { work_mode: mode } }];
  },

  /** Target chamber temperature. Auto and Always On store it under different legacy names. */
  setTarget(mode: BreathMode, temp: number): readonly Command[] {
    const { min, max } = BREATH_LIMITS.targetTemp;
    assertIntegerInRange('Target temperature', temp, min, max);
    if (mode === BreathMode.AlwaysOn) return [{ settings: { set_temp: temp, target_temp: temp } }];
    if (mode === BreathMode.Auto) return [{ settings: { temp, target_temp: temp } }];
    throw new RangeError('Set the drying temperature with startDrying, not setTarget');
  },

  /** Bed temperature that switches the heater on in Auto mode. */
  setBedTrigger(temp: number): readonly Command[] {
    const { min, max } = BREATH_LIMITS.bedTrigger;
    assertIntegerInRange('Bed trigger temperature', temp, min, max);
    return [{ settings: { hotbedtemp: temp } }];
  },

  startDrying({ preset, temp, hours }: StartDryingOptions): readonly Command[] {
    if (asPreset(preset) === null) throw new RangeError(`Unknown drying preset ${String(preset)}`);
    assertIntegerInRange('Drying temperature', temp, BREATH_LIMITS.dryingTemp.min, BREATH_LIMITS.dryingTemp.max);
    assertIntegerInRange('Drying time (hours)', hours, BREATH_LIMITS.dryingHours.min, BREATH_LIMITS.dryingHours.max);
    return [
      {
        settings: {
          work_mode: BreathMode.FilamentDrying,
          filament_drying_mode: preset,
          filament_temp: temp,
          filament_timer: hours,
          isrunning: 1,
          drying_running: true,
        },
      },
    ];
  },

  stopDrying(): readonly Command[] {
    return [{ settings: { isrunning: 0, drying_running: false } }];
  },

  reboot(): readonly Command[] {
    return [{ settings: { reset: 1 } }];
  },
} as const;
