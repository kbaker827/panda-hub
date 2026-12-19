import { describe, expect, it } from 'vitest';
import { AlertWatcher, type Alert } from '../src/alerts';
import { familyAmong } from '../src/catalog';
import { deriveDeviceId, readDevice } from '../src/identify';
import type { FetchLike } from '../src/links';
import { probeAny, probeScanned, type TransportDeps } from '../src/probes';
import type { DeviceView } from '../src/registry';

// Trimmed from a real Panda Breath running DragonBreath v1.1.19.
const INFO = { api_version: 2, device_id: 'dragonbreath-a1b2c3', firmware: 'v1.1.19', project: 'dragonbreath' };
const STATE = {
  device_id: 'dragonbreath-a1b2c3',
  firmware: 'v1.1.19',
  mode: 'off',
  target: { requested_c: 0, effective_c: 0, maximum_c: 70 },
  heater: { output: false },
  fan: { effective_percent: 0 },
  sensors: { chamber: { temperature_c: 26.2, status: 'ok' }, ptc: { temperature_c: 25.7, status: 'ok' } },
  drying: { active: false, remaining_seconds: 0 },
  safety: { fault_latched: false, reason: null },
};
const moonraker = (about: unknown, status: object) => ({
  '/server/info': { result: {} },
  '/machine/system_info': { result: { system_info: about } },
  '/printer/objects/query': { result: { status } },
});

function network(routes: Record<string, unknown>, options: { silent?: boolean } = {}): { deps: TransportDeps; asked: string[] } {
  const asked: string[] = [];
  const fetchFn: FetchLike = (url, init) => {
    asked.push(url);
    if (options.silent) return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timeout'))));
    const path = Object.keys(routes).find((key) => (key === '/' ? new URL(url).pathname === '/' : url.includes(key)));
    const body = path === undefined ? '' : typeof routes[path] === 'string' ? (routes[path] as string) : JSON.stringify(routes[path]);
    return Promise.resolve({ ok: path !== undefined, status: path === undefined ? 404 : 200, text: async () => body });
  };
  const socketFactory = () => {
    const socket = { onopen: null, onmessage: null, onclose: null, onerror: null as ((e: unknown) => void) | null, send() {}, close() {} };
    if (!options.silent) setTimeout(() => socket.onerror?.({}), 0);
    return socket;
  };
  return { deps: { fetch: fetchFn, mqtt: null, socketFactory }, asked };
}

describe('finding devices', () => {
  it('finds a Panda Breath running DragonBreath, by address and in a phone scan', async () => {
    const { deps } = network({ '/api/v2/info': INFO, '/api/v2/state': STATE });
    expect(await probeAny(deps, '10.0.0.8')).toMatchObject({ kind: 'dragonbreath', host: '10.0.0.8' });
    expect(await probeScanned(deps, '10.0.0.8', 200)).toMatchObject({ kind: 'dragonbreath', host: '10.0.0.8' });
    const other = network({ '/api/v2/info': { project: 'something-else' }, '/api/v2/state': STATE });
    expect(await probeScanned(other.deps, '10.0.0.8', 200)).toBeNull();
  });

  it('finds a Panda Touch in a phone scan', async () => {
    expect(await probeScanned(network({ '/': '<title>Panda Touch</title>' }).deps, '10.0.0.3', 200)).toMatchObject({ kind: 'touch' });
  });

  it('asks an empty address nothing more after the first round', async () => {
    const { deps, asked } = network({}, { silent: true });
    expect(await probeScanned(deps, '10.0.0.200', 50)).toBeNull();
    expect(asked.some((url) => url.includes('/api/v2') || url.endsWith('10.0.0.200/'))).toBe(false);
  });

  it('tells a Snapmaker U1 from other Klipper printers', async () => {
    const hot = { temperature: 25 };
    const four = { extruder: hot, extruder1: hot, extruder2: hot, extruder3: hot };
    const named = network(moonraker({ product_info: { machine_type: 'Snapmaker U1' } }, { extruder: {} }));
    expect(await probeScanned(named.deps, '10.0.0.5', 200)).toMatchObject({ kind: 'u1', host: '10.0.0.5:7125' });
    const older = network(moonraker({}, four));
    expect(await probeAny(older.deps, '10.0.0.5:7125')).toMatchObject({ kind: 'u1' });
    const sovol = network(moonraker({ distribution: { name: 'SPI-XI' } }, { extruder: hot, extruder1: {}, extruder2: {}, extruder3: {} }));
    expect(await probeScanned(sovol.deps, '10.0.0.6', 200)).toBeNull();
    const otherMake = network(moonraker({ product_info: { machine_type: 'Other' } }, four));
    expect(await probeAny(otherMake.deps, '10.0.0.6:7125')).toBeNull();
  });
});

describe('DragonBreath', () => {
  it('is listed with the U1 unless there is gear for a Bambu Lab printer', () => {
    expect(familyAmong('dragonbreath', ['dragonbreath', 'u1', 'popknomi'])).toBe('pop');
    expect(familyAmong('dragonbreath', ['dragonbreath', 'popknomi'])).toBe('panda');
    expect(familyAmong('dragonbreath', ['dragonbreath', 'u1', 'status'])).toBe('panda');
    expect(familyAmong('status', ['status', 'u1'])).toBe('panda');
    expect(familyAmong('u1', ['u1'])).toBe('pop');
  });

  it('reads its state and keeps its id when its address changes', () => {
    expect(readDevice('dragonbreath', STATE)).toEqual({
      kind: 'dragonbreath', firmware: 'v1.1.19', mode: 'off', chamberTemp: 26.2, heaterTemp: 25.7, targetTemp: null, heating: false,
      fanPercent: 0, drying: { running: false, remainingSeconds: 0 }, faulted: false, faultReason: null,
    });
    expect(deriveDeviceId(STATE, '10.0.0.8')).toBe('dragonbreath-a1b2c3');
    expect(readDevice('dragonbreath', { sensors: { chamber: { temperature_c: -50, status: 'open' } } })).toMatchObject({ chamberTemp: null });
  });

  it('alerts when drying ends and when the heater faults', () => {
    const view = (state: object) =>
      ({ id: 'd', name: 'Breath', status: 'open', state: readDevice('dragonbreath', { ...STATE, ...state }) }) as unknown as DeviceView;
    const alerts: Alert[] = [];
    const watcher = new AlertWatcher();
    watcher.onAlert((alert) => alerts.push(alert));
    watcher.update(view({ drying: { active: true } }));
    watcher.update(view({}));
    watcher.update(view({ safety: { fault_latched: true, reason: 'ptc_overtemp' } }));
    watcher.update(view({ safety: { fault_latched: true, reason: 'ptc_overtemp' } }));
    expect(alerts.map((alert) => alert.kind)).toEqual(['drying-done', 'sensor-fault']);
    expect(alerts[1]?.body).toContain('ptc_overtemp');
  });
});
