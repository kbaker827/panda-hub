import { describe, expect, it } from 'vitest';
import { deriveDeviceId, displayName, identifyKind, readDevice } from '../src/identify';

describe('identifyKind', () => {
  it('recognises Panda Breath and Panda Status by their fields', () => {
    expect(identifyKind({ settings: { cal_warehouse_temp: 30 } })).toBe('breath');
    expect(identifyKind({ settings: { rgb_info_mode: 0 } })).toBe('status');
    expect(identifyKind({ led: { brightness: 10 } })).toBe('status');
  });

  it('falls back to the hostname, access point name, then the host hint', () => {
    expect(identifyKind({ sta: { hostname: 'PandaKnomi' } })).toBe('knomi');
    expect(identifyKind({ ap: { ssid: 'Panda_Breath_A1B2C3D4E5F6' } })).toBe('breath');
    expect(identifyKind({}, 'panda-status.local')).toBe('status');
    expect(identifyKind({}, '10.0.0.4')).toBe('unknown');
  });
});

describe('deriveDeviceId', () => {
  it('uses the MAC from the access point name when there is one', () => {
    expect(deriveDeviceId({ ap: { ssid: 'Panda_Breath_A1B2C3D4E5F6' } }, '10.0.0.4')).toBe('a1b2c3d4e5f6');
  });

  it('falls back to the host', () => {
    expect(deriveDeviceId({}, 'PandaKnomi.local')).toBe('host-pandaknomi.local');
  });
});

describe('readDevice and displayName', () => {
  it('dispatches by kind', () => {
    expect(readDevice('breath', {}).kind).toBe('breath');
    expect(readDevice('status', {}).kind).toBe('status');
    expect(readDevice('knomi', {}).kind).toBe('knomi');
    expect(readDevice('unknown', { settings: { fw_version: '1' } })).toMatchObject({ kind: 'unknown', firmware: '1' });
  });

  it('names a device after its printer when bound', () => {
    expect(displayName('breath', { printer: { name: 'Shop X1C' } })).toBe('Shop X1C · Panda Breath');
    expect(displayName('knomi', {})).toBe('Panda Knomi');
  });
});
