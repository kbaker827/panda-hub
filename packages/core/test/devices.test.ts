import { describe, expect, it } from 'vitest';
import { BreathMode, DryingPreset, breathCommands, readBreath } from '../src/devices/breath';
import { LightEffect, readStatus, statusCommands } from '../src/devices/status';
import { readKnomi } from '../src/devices/knomi';
import { commonCommands } from '../src/common';

describe('Panda Breath', () => {
  it('reads a v1.0.4 snapshot', () => {
    const state = readBreath({
      settings: {
        work_on: true,
        work_mode: 2,
        cal_warehouse_temp: 38.4,
        warehouse_temper: 39.9,
        cal_ptc_temp: 81.2,
        target_temp: 45,
        hotbedtemp: 50,
        drying_running: 'OFF',
        filament_drying_mode: 2,
        drying_remaining_min: 30,
        ptc_sensor_status: 0,
        fw_version: 'V1.0.4',
      },
      printer: { name: 'X1C', sn: '00M00A000000000', ip: '10.0.0.20' },
      sta: { ip: '10.0.0.30', hostname: 'PandaBreath' },
      ap: { on: 0, ssid: 'Panda_Breath_A1B2C3D4E5F6' },
    });
    expect(state).toMatchObject({
      kind: 'breath',
      on: true,
      mode: BreathMode.AlwaysOn,
      chamberTemp: 38.4,
      heaterTemp: 81.2,
      targetTemp: 45,
      bedTrigger: 50,
      drying: { running: false, preset: DryingPreset.PETG, remainingSeconds: 1800 },
      heaterSensor: 'ok',
      firmware: 'V1.0.4',
      printer: { name: 'X1C', serial: '00M00A000000000', ip: '10.0.0.20', state: null },
      network: { ip: '10.0.0.30', hostname: 'PandaBreath', accessPointOn: false },
    });
  });

  it('falls back to legacy field names and reports sensor faults', () => {
    const state = readBreath({ settings: { warehouse_temper: 30, temp: 40, isrunning: 1, remaining_seconds: 90, ptc_sensor_status: 2, work_mode: 9 } });
    expect(state.chamberTemp).toBe(30);
    expect(state.targetTemp).toBe(40);
    expect(state.drying.running).toBe(true);
    expect(state.drying.remainingSeconds).toBe(90);
    expect(state.heaterSensor).toBe('short');
    expect(state.mode).toBeNull();
    expect(state.printer).toBeNull();
  });

  it('reports open and unknown heater sensor states', () => {
    expect(readBreath({ settings: { ptc_sensor_status: 1 } }).heaterSensor).toBe('open');
    expect(readBreath({}).heaterSensor).toBe('unknown');
    expect(readBreath({}).drying.remainingSeconds).toBeNull();
  });

  it('builds power and mode commands', () => {
    expect(breathCommands.power(true)).toEqual([{ settings: { work_on: true } }]);
    expect(breathCommands.setMode(BreathMode.Auto)).toEqual([{ settings: { work_mode: 1 } }]);
    expect(() => breathCommands.setMode(7 as BreathMode)).toThrow(RangeError);
  });

  it('sends both the legacy and new target field for each mode', () => {
    expect(breathCommands.setTarget(BreathMode.AlwaysOn, 45)).toEqual([{ settings: { set_temp: 45, target_temp: 45 } }]);
    expect(breathCommands.setTarget(BreathMode.Auto, 40)).toEqual([{ settings: { temp: 40, target_temp: 40 } }]);
    expect(() => breathCommands.setTarget(BreathMode.FilamentDrying, 50)).toThrow(/startDrying/);
    expect(() => breathCommands.setTarget(BreathMode.AlwaysOn, 61)).toThrow(RangeError);
  });

  it('validates the bed trigger', () => {
    expect(breathCommands.setBedTrigger(50)).toEqual([{ settings: { hotbedtemp: 50 } }]);
    expect(() => breathCommands.setBedTrigger(-1)).toThrow(RangeError);
  });

  it('starts and stops drying within the device limits', () => {
    expect(breathCommands.startDrying({ preset: DryingPreset.Custom, temp: 55, hours: 6 })).toEqual([
      { settings: { work_mode: 3, filament_drying_mode: 3, filament_temp: 55, filament_timer: 6, isrunning: 1, drying_running: true } },
    ]);
    expect(() => breathCommands.startDrying({ preset: DryingPreset.PLA, temp: 70, hours: 4 })).toThrow(/Drying temperature/);
    expect(() => breathCommands.startDrying({ preset: DryingPreset.PLA, temp: 50, hours: 13 })).toThrow(/hours/);
    expect(() => breathCommands.startDrying({ preset: 5 as DryingPreset, temp: 50, hours: 2 })).toThrow(/preset/);
    expect(breathCommands.stopDrying()).toEqual([{ settings: { isrunning: 0, drying_running: false } }]);
    expect(breathCommands.reboot()).toEqual([{ settings: { reset: 1 } }]);
  });
});

describe('Panda Status', () => {
  it('reads idle brightness from list2 first, then led', () => {
    const fromList = readStatus({ settings: { list2: [{}, { brightness: 140 }], current_mode: 1 } });
    expect(fromList.idleBrightness).toBe(100);
    expect(fromList.effect).toBe(LightEffect.H2D);
    expect(readStatus({ led: { brightness: 42 } }).idleBrightness).toBe(42);
    expect(readStatus({ settings: { list2: [{}, { brightness: 'x' }] } }).idleBrightness).toBeNull();
    expect(readStatus({ settings: { current_mode: 5 } }).effect).toBeNull();
  });

  it('switches to idle mode before setting a brightness, and only sets level 0 to turn off', () => {
    expect(statusCommands.setIdleLight(60)).toEqual([
      { settings: { rgb_info_mode: 1, device_wakeup: 1 } },
      { settings: { rgb_info_brightness: '60', device_wakeup: 1 } },
    ]);
    expect(statusCommands.setIdleLight(0)).toEqual([{ settings: { rgb_info_brightness: '0', device_wakeup: 1 } }]);
    expect(() => statusCommands.setIdleLight(101)).toThrow(RangeError);
  });

  it('sets the light effect', () => {
    expect(statusCommands.setEffect(LightEffect.Music)).toEqual([{ settings: { rgb_info_mode: 0 } }]);
    expect(() => statusCommands.setEffect(3 as LightEffect)).toThrow(RangeError);
  });
});

describe('Panda Knomi and shared commands', () => {
  it('reads firmware, printer and network', () => {
    expect(readKnomi({ settings: { fw_version: 'v1.0.5' }, printer: { state: 'RUNNING' }, sta: { ip: '10.0.0.9' } })).toMatchObject({
      kind: 'knomi',
      firmware: 'v1.0.5',
      printer: { state: 'RUNNING' },
      network: { ip: '10.0.0.9' },
    });
  });

  it('toggles the access point', () => {
    expect(commonCommands.setAccessPoint(false)).toEqual([{ ap: { on: 0 } }]);
    expect(commonCommands.setAccessPoint(true)).toEqual([{ ap: { on: 1 } }]);
  });
});
