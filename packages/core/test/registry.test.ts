import { describe, expect, it } from 'vitest';
import type { SocketLike } from '../src/connection';
import { PollingLink } from '../src/links';
import { DeviceRegistry, NotFoundError, isDeviceRecord, mapLimited, probeWith, type DeviceRecord, type ProbeResult } from '../src/registry';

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
  const sockets: SilentSocket[] = [];
  const hub = new DeviceRegistry({
    store: { load: async () => saved, save: async (devices) => void writes.push([...devices]) },
    socketFactory: () => {
      const socket = new SilentSocket();
      sockets.push(socket);
      return socket;
    },
    probe: async (host) => found.find((item) => item.host === host) ?? null,
    scan: async () => found,
  });
  return { hub, writes, sockets };
}

describe('DeviceRegistry', () => {
  it('reconnects saved devices on start and lists them by name', async () => {
    const { hub, sockets } = makeHub([
      { id: 'b', host: '10.0.0.3', kind: 'status', name: 'Zeta' },
      { id: 'a', host: '10.0.0.2', kind: 'breath', name: 'Alpha' },
    ]);
    await hub.start();
    expect(sockets).toHaveLength(2);
    expect(hub.list().map((device) => device.name)).toEqual(['Alpha', 'Zeta']);
    expect(hub.get('a')).toMatchObject({ kind: 'breath', status: 'connecting', state: { kind: 'breath' } });
    hub.stop();
    expect(hub.list()).toEqual([]);
  });

  it('keeps one entry per device when its address changes', async () => {
    const snapshot = { ap: { ssid: 'Panda_Knomi_AABBCCDDEEFF' } };
    const { hub, writes } = makeHub([], [
      { host: '10.0.0.4', snapshot },
      { host: '10.0.0.9', snapshot },
    ]);
    await hub.add('10.0.0.4');
    await hub.add('10.0.0.4');
    expect(writes).toHaveLength(1);
    await hub.add('10.0.0.9');
    expect(hub.list()).toHaveLength(1);
    expect(hub.get('aabbccddeeff')).toMatchObject({ host: '10.0.0.9', kind: 'knomi' });
  });

  it('keeps a connected device on its current address when found under another name', async () => {
    const snapshot = { ap: { ssid: 'Panda_Breath_AABBCCDDEEFF' } };
    const { hub, sockets } = makeHub([], [
      { host: '10.0.0.4', snapshot },
      { host: 'pandabreath.local', snapshot },
    ]);
    await hub.add('10.0.0.4');
    sockets[0]!.onopen?.({});
    await hub.add('PandaBreath.local');
    expect(hub.get('aabbccddeeff').host).toBe('10.0.0.4');
    expect(sockets).toHaveLength(1);
  });

  it('shares one scan between callers and saves one write at a time', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    let scans = 0;
    const hub = new DeviceRegistry({
      store: {
        load: async () => [],
        save: async (records) => {
          order.push(`start ${records.length}`);
          await new Promise((resolve) => setTimeout(resolve, 5));
          order.push(`end ${records.length}`);
        },
      },
      socketFactory: () => new SilentSocket(),
      probe: async (host) => ({ host, snapshot: {} }),
      scan: async () => {
        scans += 1;
        await new Promise<void>((resolve) => (release = resolve));
        return [{ host: '10.0.0.6', snapshot: {} }];
      },
    });
    const first = hub.scan();
    const second = hub.scan();
    const added = hub.add('10.0.0.7');
    release();
    await Promise.all([first, second, added]);
    expect(scans).toBe(1);
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('adopts everything a scan finds', async () => {
    const { hub } = makeHub([], [{ host: '10.0.0.5', snapshot: { settings: { rgb_info_mode: 0 } } }]);
    const devices = await hub.scan();
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ id: 'host-10.0.0.5', kind: 'status' });
  });

  it('reports unknown devices and hosts with nothing on them', async () => {
    const { hub } = makeHub();
    await expect(hub.add('10.0.0.200')).rejects.toBeInstanceOf(NotFoundError);
    expect(() => hub.get('missing')).toThrow(NotFoundError);
    await expect(hub.send('missing', [])).rejects.toBeInstanceOf(NotFoundError);
    await expect(hub.remove('missing')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('tells listeners when a device changes, until they unsubscribe', async () => {
    const { hub, sockets } = makeHub([{ id: 'x', host: '10.0.0.7', kind: 'unknown', name: 'Panda device' }]);
    await hub.start();
    const names: string[] = [];
    const leave = hub.onChange((device) => names.push(`${device.kind}:${device.status}`));
    sockets[0]!.onopen?.({});
    sockets[0]!.onmessage?.({ data: JSON.stringify({ settings: { cal_warehouse_temp: 25 } }) });
    expect(names).toEqual(['unknown:open', 'breath:open']);
    leave();
    sockets[0]!.onmessage?.({ data: JSON.stringify({ settings: { cal_warehouse_temp: 26 } }) });
    expect(names).toHaveLength(2);
    hub.stop();
  });
});

describe('probeWith', () => {
  class ScriptedSocket extends SilentSocket {
    closed = false;
    close(): void {
      this.closed = true;
    }
  }

  it('resolves with the first JSON message and closes the socket', async () => {
    let socket: ScriptedSocket | undefined;
    const pending = probeWith((url) => {
      expect(url).toBe('ws://10.0.0.8/ws');
      socket = new ScriptedSocket();
      return socket;
    }, '10.0.0.8', 1000);
    socket!.onmessage?.({ data: 'noise' });
    socket!.onmessage?.({ data: '{"settings":{"work_on":true}}' });
    expect(await pending).toEqual({ host: '10.0.0.8', snapshot: { settings: { work_on: true } } });
    expect(socket!.closed).toBe(true);
  });

  it('resolves null on error, close, timeout, a throwing factory or a bad host', async () => {
    let socket: ScriptedSocket | undefined;
    const factory = () => (socket = new ScriptedSocket());
    const onError = probeWith(factory, '10.0.0.8');
    socket!.onerror?.({});
    expect(await onError).toBeNull();
    const onClose = probeWith(factory, '10.0.0.8');
    socket!.onclose?.({});
    expect(await onClose).toBeNull();
    expect(await probeWith(factory, '10.0.0.8', 10)).toBeNull();
    expect(await probeWith(() => { throw new Error('no'); }, '10.0.0.8')).toBeNull();
    expect(await probeWith(factory, 'not a host')).toBeNull();
  });
});

describe('mapLimited and isDeviceRecord', () => {
  it('keeps order and never runs more than the limit at once', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapLimited([1, 2, 3, 4, 5], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return n * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBe(2);
    expect(await mapLimited([], 4, async () => 1)).toEqual([]);
  });

  it('accepts only well-formed records', () => {
    expect(isDeviceRecord({ id: 'a', host: 'h', kind: 'breath', name: 'n' })).toBe(true);
    expect(isDeviceRecord({ id: 'a', host: 'h', kind: 'toaster', name: 'n' })).toBe(false);
    expect(isDeviceRecord(null)).toBe(false);
  });
});

describe('DeviceRegistry with other transports', () => {
  it('trusts the kind a probe reports and opens the link the deps choose', async () => {
    const opened: DeviceRecord[] = [];
    const link = new PollingLink({ read: async () => ({ ele: { power_state: 1, power: 12 } }) });
    const hub = new DeviceRegistry({
      store: { load: async () => [], save: async () => undefined },
      socketFactory: () => new SilentSocket(),
      createLink: (record) => {
        opened.push(record);
        return link;
      },
      probe: async (host) => ({ host, kind: 'pwr', snapshot: { info: { ap_ssid: 'PandaPWR_ABCDEF' } } }),
      scan: async () => [],
    });
    const device = await hub.add('10.0.0.9');
    expect(device).toMatchObject({ id: 'pwr-abcdef', kind: 'pwr', name: 'Panda PWR' });
    expect(opened.map((record) => record.kind)).toEqual(['pwr']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hub.get('pwr-abcdef').state).toMatchObject({ kind: 'pwr', powerOn: true, watts: 12 });
    hub.stop();
  });
});
