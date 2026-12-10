import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PandaConnection, type SocketLike } from '../src/connection';
import { dropNamedDuplicates } from '../src/registry';

class FakeSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  closed = false;
  send(): void {}
  close(): void {
    this.closed = true;
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const connection = new PandaConnection('10.0.0.5', () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  }, { staleAfterMs: 1000, livenessTimeoutMs: 500, reconnectMs: 100_000 });
  return { connection, sockets };
}

describe('liveness check', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('marks a silent device offline when a fresh connection cannot open', () => {
    const { connection, sockets } = setup();
    connection.connect();
    sockets[0]!.onopen?.({});
    expect(connection.current.status).toBe('open');
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    expect(connection.current.status).toBe('open');
    vi.advanceTimersByTime(500);
    expect(connection.current.status).toBe('closed');
    expect(connection.current.error).toBe('The device stopped answering');
    expect(sockets[0]!.closed).toBe(true);
    connection.close();
  });

  it('keeps a quiet device that still accepts connections', () => {
    const { connection, sockets } = setup();
    connection.connect();
    sockets[0]!.onopen?.({});
    vi.advanceTimersByTime(1000);
    sockets[1]!.onopen?.({});
    expect(sockets[0]!.closed).toBe(true);
    vi.advanceTimersByTime(1400);
    expect(connection.current.status).toBe('open');
    connection.close();
  });

  it('never checks a device that keeps talking', () => {
    const { connection, sockets } = setup();
    connection.connect();
    sockets[0]!.onopen?.({});
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(900);
      sockets[0]!.onmessage?.({ data: '{"settings":{"work_on":true}}' });
    }
    expect(sockets).toHaveLength(1);
    connection.close();
  });

  it('treats a refused check as offline', () => {
    const { connection, sockets } = setup();
    connection.connect();
    sockets[0]!.onopen?.({});
    vi.advanceTimersByTime(1000);
    sockets[1]!.onclose?.({});
    expect(connection.current.status).toBe('closed');
    connection.close();
  });
});

describe('dropNamedDuplicates', () => {
  it('drops a name when the same device was also found by the address it reports', () => {
    const results = dropNamedDuplicates([
      { host: 'pandabreath.local', snapshot: { sta: { ip: '192.168.1.40' } } },
      { host: '192.168.1.40', snapshot: { sta: { ip: '192.168.1.40' } } },
      { host: 'pandastatus.local', snapshot: { sta: { ip: '192.168.1.41' } } },
      { host: '192.168.1.50:7125', snapshot: {} },
    ]);
    expect(results.map((result) => result.host)).toEqual(['192.168.1.40', 'pandastatus.local', '192.168.1.50:7125']);
  });
});
