import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineError, PandaConnection, normalizeHost, toWebSocketUrl, type ConnectionSnapshot, type SocketLike } from '../src/connection';

class FakeSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.({});
  }
  message(data: unknown): void {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
  drop(): void {
    this.onclose?.({});
  }
}

function setup(options = {}) {
  const sockets: FakeSocket[] = [];
  const connection = new PandaConnection('10.0.0.5', (url) => {
    const socket = new FakeSocket(url);
    sockets.push(socket);
    return socket;
  }, { now: () => 1000, ...options });
  const seen: ConnectionSnapshot[] = [];
  connection.subscribe((snapshot) => seen.push(snapshot));
  return { connection, sockets, seen, latest: () => sockets[sockets.length - 1]! };
}

describe('host handling', () => {
  it('builds the device WebSocket URL from hosts, ports and pasted URLs', () => {
    expect(toWebSocketUrl('10.0.0.5')).toBe('ws://10.0.0.5/ws');
    expect(toWebSocketUrl(' PandaBreath.local ')).toBe('ws://pandabreath.local/ws');
    expect(toWebSocketUrl('ws://10.0.0.5/ws')).toBe('ws://10.0.0.5/ws');
    expect(toWebSocketUrl('http://127.0.0.1:8081/')).toBe('ws://127.0.0.1:8081/ws');
  });

  it('rejects anything that is not a host', () => {
    expect(() => normalizeHost('10.0.0.5/admin')).toThrow(/not a valid/);
    expect(() => normalizeHost('a b')).toThrow(/not a valid/);
    expect(() => normalizeHost('host:70000')).toThrow(/out of range/);
  });
});

describe('PandaConnection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('merges pushed messages into one state', () => {
    const { connection, latest } = setup();
    connection.connect();
    latest().open();
    latest().message({ settings: { work_on: false, temp: 40 } });
    latest().message({ settings: { work_on: true } });
    latest().message('garbage');
    expect(connection.current).toMatchObject({ status: 'open', state: { settings: { work_on: true, temp: 40 } }, lastMessageAt: 1000 });
  });

  it('sends commands in order while open, and refuses them while offline instead of queuing', () => {
    const { connection, latest } = setup({ resyncAfterSendMs: 0 });
    expect(() => connection.send([{ a: 1 }])).toThrow(OfflineError);
    connection.connect();
    expect(() => connection.send([{ a: 1 }])).toThrow(/offline/);
    latest().open();
    expect(latest().sent).toEqual([]);
    connection.send([{ a: 1 }, { b: 2 }]);
    expect(latest().sent).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('reconnects with a growing delay after the socket drops', () => {
    const { connection, sockets, latest } = setup({ reconnectMs: 100 });
    connection.connect();
    latest().drop();
    expect(connection.current.status).toBe('closed');
    vi.advanceTimersByTime(99);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    latest().drop();
    vi.advanceTimersByTime(199);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
  });

  it('reconnects after a command to pick up the new state', () => {
    const { connection, sockets, latest } = setup({ resyncAfterSendMs: 3000 });
    connection.connect();
    latest().open();
    connection.send([{ settings: { work_on: true } }]);
    vi.advanceTimersByTime(3000);
    expect(sockets).toHaveLength(2);
    // The old socket keeps working until the new one is open, so the device never looks offline.
    expect(sockets[0]!.closed).toBe(false);
    expect(connection.current.status).toBe('open');
    connection.send([{ settings: { work_on: false } }]);
    expect(sockets[0]!.sent).toHaveLength(2);
    sockets[1]!.open();
    expect(sockets[0]!.closed).toBe(true);
    sockets[1]!.message({ settings: { work_on: false } });
    expect(connection.current).toMatchObject({ status: 'open', state: { settings: { work_on: false } } });
  });

  it('keeps the working socket when a resync fails to open', () => {
    const { connection, sockets } = setup({ resyncAfterSendMs: 3000 });
    connection.connect();
    sockets[0]!.open();
    connection.send([{ settings: { work_on: true } }]);
    vi.advanceTimersByTime(3000);
    sockets[1]!.drop();
    expect(connection.current.status).toBe('open');
    expect(sockets[0]!.closed).toBe(false);
    sockets[0]!.message({ settings: { work_on: true } });
    expect(connection.current.state).toEqual({ settings: { work_on: true } });
  });

  it('keeps an error handler on a dropped socket so a late error event cannot crash Node', () => {
    const { connection, latest } = setup();
    connection.connect();
    const socket = latest();
    connection.close();
    expect(typeof socket.onerror).toBe('function');
    expect(() => socket.onerror?.({})).not.toThrow();
  });

  it('stops reconnecting once closed and records factory errors', () => {
    let calls = 0;
    const connection = new PandaConnection('10.0.0.5', () => {
      calls += 1;
      throw new Error('blocked');
    }, { reconnectMs: 10 });
    connection.connect();
    expect(connection.current).toMatchObject({ status: 'closed', error: 'blocked' });
    connection.close();
    vi.advanceTimersByTime(1000);
    expect(calls).toBe(1);
  });

  it('notes socket errors and lets subscribers leave', () => {
    const { connection, latest, seen } = setup();
    connection.connect();
    latest().onerror?.({});
    expect(connection.current.error).toBe('Connection error');
    const count = seen.length;
    const leave = connection.subscribe(() => undefined);
    leave();
    connection.close();
    expect(seen.length).toBe(count + 1);
    expect(latest().closed).toBe(true);
  });
});
