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
  });
});
