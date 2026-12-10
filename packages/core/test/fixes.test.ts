import { describe, expect, it } from 'vitest';
import type { SocketLike } from '../src/connection';
import { readStatus } from '../src/devices/status';
import { estimateRemainingSeconds, readU1 } from '../src/devices/u1';
import { DeviceRegistry, MAX_LABEL_LENGTH, cleanLabel, isDeviceRecord, type DeviceRecord, type ProbeResult } from '../src/registry';

class SilentSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  send(): void {}
  close(): void {}
}

function makeHub(saved: DeviceRecord[] = [], found: ProbeResult[] = []) {
  const writes: DeviceRecord[][] = [];
  const hub = new DeviceRegistry({
    store: { load: async () => saved, save: async (devices) => void writes.push([...devices]) },
    socketFactory: () => new SilentSocket(),
    probe: async (host) => found.find((item) => item.host === host) ?? null,
    scan: async () => found,
  });
  return { hub, writes };
}

describe('device names', () => {
  it('cleans names and rejects long ones', () => {
    expect(cleanLabel('  Garage \n heater  ')).toBe('Garage heater');
    expect(cleanLabel('   ')).toBeUndefined();
    expect(cleanLabel(null)).toBeUndefined();
    expect(() => cleanLabel('x'.repeat(MAX_LABEL_LENGTH + 1))).toThrow(RangeError);
  });

  it('renames a device, saves it, and goes back to the device name on null', async () => {
    const { hub, writes } = makeHub([{ id: 'a', host: '10.0.0.2', kind: 'breath', name: 'Panda Breath' }]);
    await hub.start();
    const changes: string[] = [];
    hub.onChange((device) => changes.push(device.name));
    const renamed = await hub.rename('a', 'Garage heater');
    expect(renamed).toMatchObject({ name: 'Garage heater', label: 'Garage heater' });
    expect(changes).toEqual(['Garage heater']);
    expect(writes.at(-1)).toEqual([{ id: 'a', host: '10.0.0.2', kind: 'breath', name: 'Panda Breath', label: 'Garage heater' }]);
    expect(isDeviceRecord(writes.at(-1)?.[0])).toBe(true);
    const reset = await hub.rename('a', null);
    expect(reset.name).toBe('Panda Breath');
    expect(writes.at(-1)?.[0]).not.toHaveProperty('label');
  });

  it('keeps the name when a device moves to a new address', async () => {
    const snapshot = { ap: { ssid: 'Panda_Breath_AABBCCDDEEFF' } };
    const { hub } = makeHub([], [
      { host: '10.0.0.4', snapshot },
      { host: '10.0.0.9', snapshot },
    ]);
    await hub.add('10.0.0.4');
    await hub.rename('aabbccddeeff', 'Shop heater');
    await hub.add('10.0.0.9');
    expect(hub.get('aabbccddeeff')).toMatchObject({ host: '10.0.0.9', name: 'Shop heater' });
  });

  it('tells listeners when a device is forgotten', async () => {
    const { hub } = makeHub([{ id: 'a', host: '10.0.0.2', kind: 'breath', name: 'B' }]);
    await hub.start();
    const removed: string[] = [];
    hub.onRemove((id) => removed.push(id));
    await hub.remove('a');
    expect(removed).toEqual(['a']);
  });
});

describe('device readings', () => {
  it('reads idle brightness the device echoes back as a string', () => {
    expect(readStatus({ settings: { list2: [{}, { brightness: '75' }] } }).idleBrightness).toBe(75);
  });

  it('names U1 nozzles by extruder number even when one is missing', () => {
    const state = readU1({ extruder: { temperature: 200 }, extruder2: { temperature: 210 } });
    expect(state.nozzles.map((nozzle) => nozzle.name)).toEqual(['Nozzle 1', 'Nozzle 3']);
  });

  it('estimates the time left in a print', () => {
    expect(estimateRemainingSeconds({ printState: 'printing', progress: 0.25, printSeconds: 600 })).toBe(1800);
    expect(estimateRemainingSeconds({ printState: 'standby', progress: 0.25, printSeconds: 600 })).toBeNull();
    expect(estimateRemainingSeconds({ printState: 'printing', progress: 0.001, printSeconds: 10 })).toBeNull();
    expect(estimateRemainingSeconds({ printState: 'printing', progress: 1, printSeconds: 600 })).toBeNull();
  });
});
