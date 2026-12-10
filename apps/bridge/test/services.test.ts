import { mkdtemp, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DeviceRegistry } from '@panda-hub/core';
import { nodeSocketFactory, probe } from '../src/discovery.js';
import { createBridgeServer, type BridgeServer } from '../src/server.js';
import { startServices, type BridgeServices } from '../src/services.js';
import { startFakeDevice, waitFor, type FakeDeviceServer } from './helpers.js';

const BREATH = { settings: { work_on: true, cal_warehouse_temp: 31 }, ap: { ssid: 'Panda_Breath_A1B2C3D4E5F6' } };

describe('history, alerts and automations endpoints', () => {
  let device: FakeDeviceServer;
  let hub: DeviceRegistry;
  let services: BridgeServices;
  let bridge: BridgeServer;
  afterEach(async () => {
    services.stop();
    hub.stop();
    await bridge.close();
    await device.close();
  });

  it('serves history, alerts and saves automations to disk', async () => {
    device = await startFakeDevice(BREATH);
    const dir = await mkdtemp(path.join(tmpdir(), 'panda-services-'));
    hub = new DeviceRegistry({ store: { load: async () => [], save: async () => undefined }, socketFactory: nodeSocketFactory, probe: (host) => probe(host, 1000), scan: async () => [] });
    await hub.start();
    services = await startServices(hub, dir, () => undefined);
    bridge = createBridgeServer(hub, { host: '127.0.0.1', port: 0, token: null, dataDir: dir, webDir: null }, () => undefined, { services, allowPort: () => true });
    await new Promise<void>((resolve) => bridge.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(bridge.server.address() as AddressInfo).port}`;

    const added = (await (await fetch(`${base}/api/devices`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: device.host }) })).json()) as { device: { id: string } };
    await waitFor(() => services.history.get(added.device.id).some((series) => series.points.length > 0));
    const history = (await (await fetch(`${base}/api/devices/${added.device.id}/history`)).json()) as { history: { metric: string; points: unknown[] }[] };
    expect(history.history.find((series) => series.metric === 'chamber')?.points).toHaveLength(1);
    expect((await fetch(`${base}/api/devices/missing/history`)).status).toBe(404);

    services.alerts.emit('automation', { id: added.device.id, name: 'Breath' }, 'Test', 'Body');
    expect(((await (await fetch(`${base}/api/alerts`)).json()) as { alerts: { title: string }[] }).alerts[0]?.title).toBe('Test');

    const rule = { id: 'r1', type: 'pwr-off-after-print', enabled: true, printerId: 'u1', pwrId: 'pwr', delayMinutes: 10 };
    const put = (body: unknown) => fetch(`${base}/api/automations`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await put({ automations: [rule] })).status).toBe(200);
    expect(JSON.parse(await readFile(path.join(dir, 'automations.json'), 'utf8'))).toEqual([rule]);
    expect(((await (await fetch(`${base}/api/automations`)).json()) as { automations: unknown[] }).automations).toEqual([rule]);
    const bad = await put({ automations: [{ ...rule, delayMinutes: 999 }] });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/1 to 120/);

    // Notification settings: saved, applied, and refused when malformed.
    const putSettings = (settings: unknown) => fetch(`${base}/api/alert-settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }) });
    const saved = (await (await putSettings({ kinds: { offline: false }, mutedDevices: [added.device.id], quietHours: { start: '22:00', end: '07:00' } })).json()) as { settings: { kinds: Record<string, boolean> } };
    expect(saved.settings.kinds).toMatchObject({ offline: false, 'print-done': true });
    expect(JSON.parse(await readFile(path.join(dir, 'alert-settings.json'), 'utf8')).mutedDevices).toEqual([added.device.id]);
    expect(services.notifies({ id: 'x', kind: 'drying-done', deviceId: added.device.id, deviceName: 'B', title: '', body: '', at: Date.now() })).toBe(false);
    expect((await putSettings({ quietHours: { start: '25:00', end: '07:00' } })).status).toBe(400);
    expect((await fetch(`${base}/api/update/install`, { method: 'POST' })).status).toBe(404);

    // Forgetting a device drops the automations that use it and unmutes it.
    await put({ automations: [{ ...rule, printerId: added.device.id }, { ...rule, id: 'r2' }] });
    await fetch(`${base}/api/devices/${encodeURIComponent(added.device.id)}`, { method: 'DELETE' });
    await waitFor(() => services.automations().length === 1);
    expect(services.automations()[0]?.id).toBe('r2');
    expect(services.alertSettings().mutedDevices).toEqual([]);
  });

  it('keeps a waiting step on disk and picks it up after a restart', async () => {
    device = await startFakeDevice(BREATH);
    const dir = await mkdtemp(path.join(tmpdir(), 'panda-pending-'));
    const { writeFile } = await import('node:fs/promises');
    const rule = { id: 'r1', type: 'pwr-off-after-print', enabled: true, printerId: 'u1', pwrId: 'pwr', delayMinutes: 10 };
    await writeFile(path.join(dir, 'automations.json'), JSON.stringify([rule]));
    await writeFile(path.join(dir, 'automations-pending.json'), JSON.stringify([{ automationId: 'r1', dueAt: Date.now() + 600_000, waitedMinutes: 0 }]));
    hub = new DeviceRegistry({ store: { load: async () => [], save: async () => undefined }, socketFactory: nodeSocketFactory, probe: (host) => probe(host, 1000), scan: async () => [] });
    await hub.start();
    services = await startServices(hub, dir, () => undefined);
    bridge = createBridgeServer(hub, { host: '127.0.0.1', port: 0, token: null, dataDir: dir, webDir: null }, () => undefined, { services });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const pending = JSON.parse(await readFile(path.join(dir, 'automations-pending.json'), 'utf8')) as { automationId: string }[];
    expect(pending.map((item) => item.automationId)).toEqual(['r1']);
    expect(services.automations()).toHaveLength(1);
  });
});
