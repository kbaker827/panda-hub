import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { DeviceRegistry, type DeviceRecord } from '@panda-hub/core';
import type { BridgeConfig } from '../src/config.js';
import { nodeSocketFactory, probe } from '../src/discovery.js';
import { createBridgeServer, type BridgeServer } from '../src/server.js';
import { startFakeDevice, waitFor, type FakeDeviceServer } from './helpers.js';

const TOKEN = 'test-token-1234567890';
const BREATH = {
  settings: { work_on: false, work_mode: 2, cal_warehouse_temp: 30, target_temp: 40 },
  printer: { name: 'Shop X1C' },
  ap: { ssid: 'Panda_Breath_A1B2C3D4E5F6' },
};

interface Harness {
  readonly base: string;
  readonly hub: DeviceRegistry;
  readonly device: FakeDeviceServer;
  readonly saved: DeviceRecord[][];
  readonly bridge: BridgeServer;
}

async function startHarness(config: Partial<BridgeConfig> = {}): Promise<Harness> {
  const device = await startFakeDevice(BREATH);
  const saved: DeviceRecord[][] = [];
  const hub = new DeviceRegistry({
    store: { load: async () => [], save: async (devices) => void saved.push([...devices]) },
    socketFactory: nodeSocketFactory,
    probe: (host) => probe(host, 1000),
    scan: async () => {
      const found = await probe(device.host, 1000);
      return found ? [found] : [];
    },
  });
  await hub.start();
  const full: BridgeConfig = { host: '127.0.0.1', port: 0, token: null, dataDir: '', webDir: null, ...config };
  const bridge = createBridgeServer(hub, full, () => undefined, { resolve: async () => ['93.184.216.34'], allowPort: () => true });
  await new Promise<void>((resolve) => bridge.server.listen(0, '127.0.0.1', resolve));
  const { port } = bridge.server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, hub, device, saved, bridge };
}

/** Raw request, so headers like Host and odd paths reach the server exactly as written. */
function raw(base: string, pathname: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${pathname}`, { headers }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

function json(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

describe('bridge server', () => {
  let harness: Harness;
  afterEach(async () => {
    harness.hub.stop();
    await harness.bridge.close();
    await harness.device.close();
  });

  describe('without a token', () => {
    beforeEach(async () => {
      harness = await startHarness();
    });

    it('adds a device, reports its state and forwards commands', async () => {
      const { base, device } = harness;
      expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true, version: '0.6.2' });

      const added = await fetch(`${base}/api/devices`, json({ host: device.host }));
      expect(added.status).toBe(201);
      const { device: view } = (await added.json()) as { device: { id: string; kind: string } };
      expect(view).toMatchObject({ id: 'a1b2c3d4e5f6', kind: 'breath' });
      expect(harness.saved.at(-1)).toEqual([{ id: 'a1b2c3d4e5f6', host: device.host, kind: 'breath', name: 'Shop X1C · Panda Breath' }]);

      await waitFor(() => harness.hub.get('a1b2c3d4e5f6').status === 'open');
      const listed = (await (await fetch(`${base}/api/devices`)).json()) as { devices: Array<{ state: { chamberTemp: number } }> };
      expect(listed.devices[0]?.state.chamberTemp).toBe(30);

      const sent = await fetch(`${base}/api/devices/a1b2c3d4e5f6/commands`, json({ commands: [{ settings: { work_on: true } }] }));
      expect(sent.status).toBe(202);
      await waitFor(() => device.received.length > 0);
      expect(device.received[0]).toEqual({ settings: { work_on: true } });

      expect((await fetch(`${base}/api/devices/a1b2c3d4e5f6`)).status).toBe(200);
      expect((await fetch(`${base}/api/devices/a1b2c3d4e5f6`, { method: 'DELETE' })).status).toBe(204);
      expect((await fetch(`${base}/api/devices/a1b2c3d4e5f6`)).status).toBe(404);
    });

    it('scans and pushes device updates over the events socket', async () => {
      const { base } = harness;
      const events: Array<{ type: string }> = [];
      const socket = new WebSocket(`${base.replace('http', 'ws')}/api/events`, ['panda-hub']);
      socket.on('message', (data) => events.push(JSON.parse(data.toString()) as { type: string }));
      await new Promise((resolve) => socket.once('open', resolve));
      const scanned = (await (await fetch(`${base}/api/scan`, { method: 'POST' })).json()) as { devices: unknown[] };
      expect(scanned.devices).toHaveLength(1);
      await waitFor(() => events.some((event) => event.type === 'device'));
      expect(events[0]?.type).toBe('devices');
      socket.close();
    });

    it('renames a device and tells open pages when one is forgotten', async () => {
      const { base, device } = harness;
      await fetch(`${base}/api/devices`, json({ host: device.host }));
      const events: Array<{ type: string; id?: string }> = [];
      const socket = new WebSocket(`${base.replace('http', 'ws')}/api/events`, ['panda-hub']);
      socket.on('message', (data) => events.push(JSON.parse(data.toString()) as { type: string }));
      await new Promise((resolve) => socket.once('open', resolve));

      const renamed = await fetch(`${base}/api/devices/a1b2c3d4e5f6`, { ...json({ name: 'Garage heater' }), method: 'PATCH' });
      expect(renamed.status).toBe(200);
      expect(((await renamed.json()) as { device: { name: string } }).device.name).toBe('Garage heater');
      expect(harness.saved.at(-1)?.[0]).toMatchObject({ label: 'Garage heater' });
      expect((await fetch(`${base}/api/devices/a1b2c3d4e5f6`, { ...json({ name: 42 }), method: 'PATCH' })).status).toBe(400);
      expect((await fetch(`${base}/api/devices/a1b2c3d4e5f6`, { ...json({ name: 'x'.repeat(61) }), method: 'PATCH' })).status).toBe(400);

      expect((await fetch(`${base}/api/devices/a1b2c3d4e5f6`, { method: 'DELETE' })).status).toBe(204);
      await waitFor(() => events.some((event) => event.type === 'removed'));
      expect(events.find((event) => event.type === 'removed')).toEqual({ type: 'removed', id: 'a1b2c3d4e5f6' });
      socket.close();
    });

    it('reports update checks, which are off unless the bridge turns them on', async () => {
      const { base } = harness;
      const reply = (await (await fetch(`${base}/api/update`)).json()) as { update: { enabled: boolean; available: boolean } };
      expect(reply.update).toMatchObject({ enabled: false, available: false });
    });

    it('answers 409 when a device is offline instead of queuing the command', async () => {
      const { base, device } = harness;
      await fetch(`${base}/api/devices`, json({ host: device.host }));
      await device.close();
      await waitFor(() => harness.hub.get('a1b2c3d4e5f6').status !== 'open');
      const sent = await fetch(`${base}/api/devices/a1b2c3d4e5f6/commands`, json({ commands: [{ settings: { work_on: true } }] }));
      expect(sent.status).toBe(409);
      expect(((await sent.json()) as { error: string }).error).toMatch(/offline/);
    });

    it('survives a client sending an oversized frame', async () => {
      const { base } = harness;
      const socket = new WebSocket(`${base.replace('http', 'ws')}/api/events`, ['panda-hub']);
      await new Promise((resolve) => socket.once('open', resolve));
      const closed = new Promise((resolve) => socket.once('close', resolve));
      socket.send('x'.repeat(10_000));
      await closed;
      expect((await fetch(`${base}/api/health`)).status).toBe(200);
    });

    it('refuses other websites and bad requests', async () => {
      const { base } = harness;
      expect(await raw(base, '/api/devices', { Origin: 'https://evil.example' })).toBe(403);
      expect(await raw(base, '/api/devices', { Host: 'evil.example' })).toBe(403);
      expect(await raw(base, '/api/devices', { Origin: 'http://localhost:8081' })).toBe(200);
      const cors = await fetch(`${base}/api/devices`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:8081' } });
      expect(cors.headers.get('access-control-allow-origin')).toBe('http://localhost:8081');
      expect((await fetch(`${base}/api/devices`, { method: 'POST', body: '{}' })).status).toBe(415);
      expect((await fetch(`${base}/api/devices`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status).toBe(400);
      expect((await fetch(`${base}/api/devices`, json({ host: 'bad host' }))).status).toBe(400);
      expect((await fetch(`${base}/api/devices`, json({ host: '127.0.0.1:1' }))).status).toBe(404);
      expect((await fetch(`${base}/api/devices`, json({ host: '8.8.8.8' }))).status).toBe(400);
      expect((await fetch(`${base}/api/devices`, json({ host: 'public.example' }))).status).toBe(400);
      expect(await raw(base, '/api/devices/%E0%A4%A')).toBe(400);
      expect((await fetch(`${base}/api/devices`, json({ host: 'x'.repeat(20000) }))).status).toBe(413);
      expect((await fetch(`${base}/api/devices/nope/commands`, json({ commands: [{ ota: { on: 1 } }] }))).status).toBe(404);
      expect((await fetch(`${base}/api/devices`, { method: 'PUT' })).status).toBe(405);
      expect((await fetch(`${base}/api/other`)).status).toBe(404);
      expect((await fetch(`${base}/`)).status).toBe(404);
    });
  });

  describe('with a token', () => {
    beforeEach(async () => {
      harness = await startHarness({ token: TOKEN });
    });

    it('requires the bearer token on HTTP and the subprotocol token on the events socket', async () => {
      const { base } = harness;
      expect((await fetch(`${base}/api/devices`)).status).toBe(401);
      expect((await fetch(`${base}/api/devices`, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
      expect((await fetch(`${base}/api/devices`, { headers: { Authorization: `Bearer ${TOKEN}`, Origin: 'https://phone.example' } })).status).toBe(200);

      const rejected = new WebSocket(`${base.replace('http', 'ws')}/api/events`, ['panda-hub']);
      await new Promise((resolve) => rejected.once('error', resolve));
      const accepted = new WebSocket(`${base.replace('http', 'ws')}/api/events`, ['panda-hub', TOKEN]);
      await new Promise((resolve) => accepted.once('open', resolve));
      expect(accepted.protocol).toBe('panda-hub');
      accepted.close();
    });
  });

  describe('serving the web app', () => {
    let dir = '';
    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'panda-web-'));
      await mkdir(path.join(dir, 'assets'));
      await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>Panda Hub</title>');
      await writeFile(path.join(dir, 'assets', 'app.js'), 'export {}');
      harness = await startHarness({ webDir: dir });
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('serves files, falls back to index.html, and blocks path traversal', async () => {
      const { base } = harness;
      const script = await fetch(`${base}/assets/app.js`);
      expect(script.headers.get('content-type')).toContain('text/javascript');
      expect(script.headers.get('x-frame-options')).toBe('DENY');
      expect(await (await fetch(`${base}/devices/123`)).text()).toContain('Panda Hub');
      expect(await raw(base, '/..%2f..%2fsecret')).toBe(404);
    });
  });
});

describe('device firmware', () => {
  let harness: Harness;
  afterEach(async () => {
    harness.hub.stop();
    await harness.bridge.close();
    await harness.device.close();
  });

  it('reports it, and turns down installs that make no sense', async () => {
    harness = await startHarness();
    const { base } = harness;
    const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const { devices } = (await (await fetch(`${base}/api/scan`, { method: 'POST' })).json()) as { devices: { id: string }[] };
    const path = `/api/devices/${encodeURIComponent(devices[0]!.id)}/firmware`;
    expect(await (await fetch(`${base}${path}`)).json()).toMatchObject({ firmware: { method: null, available: false, job: null } });
    expect((await post(path, {})).status).toBe(400);
    expect((await post(path, { version: 'v9.9.9' })).status).toBe(409);
    expect((await fetch(`${base}/api/devices/nope/firmware`)).status).toBe(404);
  });
});
