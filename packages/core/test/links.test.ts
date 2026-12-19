import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandError, MqttLink, PollingLink, ReadOnlyError, fetchJson, type MqttClientLike } from '../src/links';
import { OfflineError } from '../src/connection';
import { createLink, probeAny, probeSensePro, type TransportDeps } from '../src/probes';
import type { FetchLike } from '../src/links';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('PollingLink', () => {
  it('polls, goes offline on failure and refreshes after a command', async () => {
    let reads = 0;
    let fail = false;
    const writes: unknown[] = [];
    const link = new PollingLink({
      intervalMs: 1000,
      now: () => 42,
      read: async () => {
        reads += 1;
        if (fail) throw new Error('timeout');
        return { n: reads };
      },
      write: async (commands) => {
        writes.push(commands);
      },
    });
    expect(() => link.send([{ a: 1 }])).toThrow(OfflineError);
    link.connect();
    link.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(link.current).toMatchObject({ status: 'open', state: { n: 1 }, lastMessageAt: 42 });
    link.send([{ a: 1 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toHaveLength(1);
    expect(reads).toBe(2);
    fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(link.current).toMatchObject({ status: 'open', error: 'timeout' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(link.current).toMatchObject({ status: 'closed', error: 'timeout' });
    link.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(reads).toBe(5);
  });

  it('reports failed commands and refuses them on read-only devices', async () => {
    const link = new PollingLink({ read: async () => ({}), write: async () => { throw new Error('HTTP 500'); } });
    link.connect();
    await vi.advanceTimersByTimeAsync(0);
    const sent = link.send([{}]);
    await expect(sent).rejects.toBeInstanceOf(CommandError);
    await expect(sent).rejects.toThrow("The device didn't accept the command: HTTP 500");
    link.close();
    expect(() => new PollingLink({ read: async () => ({}) }).send([{}])).toThrow(ReadOnlyError);
  });
});

class FakeMqtt implements MqttClientLike {
  handlers = new Map<string, (...args: never[]) => void>();
  subscribed: string[] = [];
  ended = false;
  on(event: string, listener: (...args: never[]) => void) {
    this.handlers.set(event, listener);
    return this;
  }
  subscribe(topic: string) {
    this.subscribed.push(topic);
  }
  end() {
    this.ended = true;
  }
  emit(event: string, ...args: unknown[]) {
    (this.handlers.get(event) as ((...values: unknown[]) => void) | undefined)?.(...args);
  }
}

describe('PollingLink after a command', () => {
  it('polls again when a command lands during a poll, dropping the stale answer', async () => {
    const answers = [{ power: 0 }, { power: 1 }];
    let release: () => void = () => undefined;
    let reads = 0;
    const link = new PollingLink({
      intervalMs: 60_000,
      read: async () => {
        reads += 1;
        if (reads === 2) await new Promise<void>((resolve) => (release = resolve));
        return answers[Math.min(reads - 2, 1)] ?? { power: 0 };
      },
      write: async () => undefined,
    });
    link.connect();
    await vi.advanceTimersByTimeAsync(0);
    link.send([{}]);
    await vi.advanceTimersByTimeAsync(0);
    link.send([{}]);
    await vi.advanceTimersByTimeAsync(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(3);
    expect(link.current.state).toEqual({ power: 1 });
    link.close();
  });
});

describe('MqttLink', () => {
  it('subscribes on connect and keeps the latest reading', () => {
    const client = new FakeMqtt();
    const link = new MqttLink('mqtt://10.0.0.7:1883', 'pandasensepro/sensor', () => client, () => 7);
    link.connect();
    link.connect();
    client.emit('connect');
    expect(client.subscribed).toEqual(['pandasensepro/sensor']);
    client.emit('message', 'other/topic', Buffer.from('{}'));
    client.emit('message', 'pandasensepro/sensor', Buffer.from('{"data":{"co2":500}}'));
    client.emit('message', 'pandasensepro/sensor', Buffer.from('{"data":{"aqi":9}}'));
    expect(link.current).toMatchObject({ status: 'open', state: { sensor: { co2: 500, aqi: 9 } }, lastMessageAt: 7 });
    client.emit('error', new Error('refused'));
    client.emit('close');
    expect(link.current).toMatchObject({ status: 'closed', error: 'refused' });
    expect(() => link.send()).toThrow(ReadOnlyError);
    link.close();
    expect(client.ended).toBe(true);
    const next = new FakeMqtt();
    const relink = new MqttLink('mqtt://x', 't', (() => { const clients = [client, next]; return () => clients.shift() ?? next; })());
    relink.connect();
    relink.close();
    relink.connect();
    next.emit('connect');
    client.emit('close');
    expect(relink.current.status).toBe('open');
  });

  it('explains when MQTT is unavailable or the client fails', () => {
    const none = new MqttLink('mqtt://x', 't', null);
    none.connect();
    expect(none.current.error).toContain('bridge');
    const broken = new MqttLink('mqtt://x', 't', () => { throw new Error('bad url'); });
    broken.connect();
    expect(broken.current.error).toBe('bad url');
  });
});

const ok = (body: unknown) => ({ ok: true, status: 200, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const notFound = { ok: false, status: 404, text: async () => '' };

function deps(routes: Record<string, unknown>, mqtt: TransportDeps['mqtt'] = null): TransportDeps {
  const fetchFn: FetchLike = async (url) => {
    const key = Object.keys(routes).find((path) => url.includes(path));
    return key === undefined ? notFound : ok(routes[key]);
  };
  return {
    fetch: fetchFn,
    mqtt,
    socketFactory: () => {
      const socket = { onopen: null, onmessage: null, onclose: null, onerror: null as ((e: unknown) => void) | null, send() {}, close() {} };
      setTimeout(() => socket.onerror?.({}), 0);
      return socket;
    },
  };
}

describe('probeAny', () => {
  it('finds a Panda PWR, a U1 and a Panda Touch', async () => {
    vi.useRealTimers();
    const pwr = deps({ '/update_ele_data': { power_state: 1 }, '/get_state': {} });
    expect(await probeAny(pwr, '10.0.0.9')).toMatchObject({ kind: 'pwr', host: '10.0.0.9' });
    const u1 = deps({ '/server/info': { result: {} }, '/machine/system_info': { result: { system_info: { product_info: { machine_type: 'Snapmaker U1' } } } }, '/printer/objects/query': { result: { status: { webhooks: { state: 'ready' } } } } });
    expect(await probeAny(u1, '10.0.0.5:7125')).toMatchObject({ kind: 'u1', host: '10.0.0.5:7125' });
    expect(await probeAny(u1, '127.0.0.1:18085')).toMatchObject({ kind: 'u1' });
    const touch = deps({ 'http://10.0.0.3/': '<title>Panda Touch</title>' });
    expect(await probeAny(touch, '10.0.0.3')).toMatchObject({ kind: 'touch' });
    expect(await probeAny(deps({ '/': '<title>router</title>' }), '10.0.0.1')).toBeNull();
    expect(await probeAny(deps({}), 'not a host!')).toBeNull();
    expect(await probeAny(deps({}), '10.0.0.7:1883')).toBeNull();
    expect(await fetchJson(pwr.fetch, 'http://10.0.0.9/update_ele_data', 100)).toEqual({ power_state: 1 });
    await expect(fetchJson(deps({ '/x': 'not json' }).fetch, 'http://h/x', 100)).rejects.toThrow('JSON');
  });

  it('finds a Panda Sense Pro by its first reading', async () => {
    const client = new FakeMqtt();
    const pending = probeSensePro(() => client, '10.0.0.7', 1000);
    client.emit('connect');
    client.emit('message', 'pandasensepro/sensor', Buffer.from('{"data":{"aqi":10}}'));
    expect(await pending).toEqual({ host: '10.0.0.7:1883', kind: 'sensepro', snapshot: { sensor: { aqi: 10 } } });
    const silent = probeSensePro(() => new FakeMqtt(), '10.0.0.7:1883', 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await silent).toBeNull();
  });
});

describe('createLink', () => {
  it('opens the right link for each transport', async () => {
    const d = deps({ '/update_ele_data': { power_state: 1 }, '/get_state': {}, '/server/info': {}, '/printer/objects/query': { result: { status: {} } }, 'http://10.0.0.3/': 'hi' });
    const record = (kind: string, host = '10.0.0.3') => ({ id: 'x', host, name: 'x', kind: kind as never });
    for (const kind of ['pwr', 'u1', 'touch']) {
      const link = createLink(d, record(kind));
      link.connect();
      await vi.advanceTimersByTimeAsync(0);
      expect(link.current.status).toBe('open');
      link.close();
    }
    expect(createLink(d, record('sensepro'))).toBeInstanceOf(MqttLink);
    expect(createLink(d, record('breath')).constructor.name).toBe('PandaConnection');
  });
});
