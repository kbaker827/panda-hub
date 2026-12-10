import { mergeState, parseMessage, type Command, type JsonObject } from './envelope';

/** The part of the WebSocket API this library uses. Browsers, React Native and the `ws` package all fit. */
export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export type SocketFactory = (url: string) => SocketLike;

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface ConnectionSnapshot {
  readonly status: ConnectionStatus;
  readonly state: JsonObject;
  readonly lastMessageAt: number | null;
  readonly error: string | null;
}

export interface ConnectionOptions {
  /** First reconnect delay; doubles up to maxReconnectMs. */
  readonly reconnectMs?: number;
  readonly maxReconnectMs?: number;
  /**
   * The devices don't echo every change, and reconnecting makes them send a fresh snapshot.
   * After a command, reconnect this long after the last one to pick up the new state. 0 turns it off.
   */
  readonly resyncAfterSendMs?: number;
  readonly now?: () => number;
}

const HOST_PATTERN = /^(\[[0-9a-f:]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)(:\d{1,5})?$/i;

/** Accepts a host, host:port, or a pasted URL, and returns the device's WebSocket URL. */
export function toWebSocketUrl(input: string): string {
  const host = normalizeHost(input);
  return `ws://${host}/ws`;
}

export function normalizeHost(input: string): string {
  const trimmed = input.trim().replace(/^(wss?|https?):\/\//i, '').replace(/\/(ws)?\/?$/i, '');
  if (!HOST_PATTERN.test(trimmed)) throw new Error(`"${input}" is not a valid host name or IP address`);
  const port = trimmed.match(/:(\d+)$/)?.[1];
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    throw new Error(`Port ${port} is out of range`);
  }
  return trimmed.toLowerCase();
}

type Listener = (snapshot: ConnectionSnapshot) => void;

/** Thrown when a command is sent to a device that isn't connected. Commands are never queued. */
export class OfflineError extends Error {}

/** One live connection to one device, with reconnects and a merged state snapshot. */
export class PandaConnection {
  readonly url: string;
  private readonly factory: SocketFactory;
  private readonly options: Required<ConnectionOptions>;
  private socket: SocketLike | null = null;
  /** A resync socket that is still opening; it replaces `socket` once open. */
  private pending: SocketLike | null = null;
  private listeners: readonly Listener[] = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private snapshot: ConnectionSnapshot = { status: 'idle', state: {}, lastMessageAt: null, error: null };

  constructor(host: string, factory: SocketFactory, options: ConnectionOptions = {}) {
    this.url = toWebSocketUrl(host);
    this.factory = factory;
    this.options = {
      reconnectMs: options.reconnectMs ?? 1000,
      maxReconnectMs: options.maxReconnectMs ?? 30000,
      resyncAfterSendMs: options.resyncAfterSendMs ?? 3000,
      now: options.now ?? Date.now,
    };
  }

  get current(): ConnectionSnapshot {
    return this.snapshot;
  }

  subscribe(listener: Listener): () => void {
    this.listeners = [...this.listeners, listener];
    listener(this.snapshot);
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  connect(): void {
    this.stopped = false;
    this.open();
  }

  /**
   * Send commands in order. Refuses when the device isn't connected: a queued "heater on"
   * that fires hours later, when nobody is watching, is worse than an error now.
   */
  send(commands: readonly Command[]): void {
    const socket = this.socket;
    if (!socket || this.snapshot.status !== 'open') {
      throw new OfflineError('The device is offline. Try again once it reconnects.');
    }
    commands.forEach((command) => socket.send(JSON.stringify(command)));
    this.scheduleResync();
  }

  close(): void {
    this.stopped = true;
    this.clearTimers();
    this.dropSocket();
    this.dropPending();
    this.update({ status: 'closed' });
  }

  private open(): void {
    this.dropSocket();
    this.dropPending();
    this.update({ status: 'connecting' });
    let socket: SocketLike;
    try {
      socket = this.factory(this.url);
    } catch (error) {
      this.update({ status: 'closed', error: describe(error) });
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.attempt = 0;
      this.update({ status: 'open', error: null });
    };
    this.wire(socket);
  }

  /**
   * Open a second socket to pick up a fresh snapshot, and swap to it once it is open.
   * The current socket keeps serving until then, so the device never looks offline
   * and commands sent meanwhile still go through.
   */
  private resync(): void {
    this.dropPending();
    let fresh: SocketLike;
    try {
      fresh = this.factory(this.url);
    } catch {
      return;
    }
    this.pending = fresh;
    fresh.onopen = () => {
      if (this.pending !== fresh || this.stopped) return;
      this.pending = null;
      this.dropSocket();
      this.socket = fresh;
      this.wire(fresh);
    };
    // A resync that fails leaves the working socket alone.
    fresh.onerror = () => undefined;
    fresh.onclose = () => {
      if (this.pending === fresh) this.pending = null;
    };
  }

  private wire(socket: SocketLike): void {
    socket.onmessage = (event) => {
      const message = parseMessage(event.data);
      if (message) {
        this.update({ state: mergeState(this.snapshot.state, message), lastMessageAt: this.options.now() });
      }
    };
    socket.onerror = () => {
      this.update({ error: 'Connection error' });
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.update({ status: 'closed' });
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(this.options.reconnectMs * 2 ** this.attempt, this.options.maxReconnectMs);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) this.open();
    }, delay);
  }

  private scheduleResync(): void {
    if (this.options.resyncAfterSendMs <= 0) return;
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null;
      if (!this.stopped && this.snapshot.status === 'open') this.resync();
    }, this.options.resyncAfterSendMs);
  }

  private dropPending(): void {
    const socket = this.pending;
    this.pending = null;
    if (socket) release(socket);
  }

  private dropSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (socket) release(socket);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.reconnectTimer = null;
    this.resyncTimer = null;
  }

  private update(change: Partial<ConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener(this.snapshot));
  }
}

/** Detach a socket and close it. */
function release(socket: SocketLike): void {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  // Keep an error handler: closing a socket that is still connecting raises an error event,
  // and Node's `ws` crashes the process if nothing listens for it.
  socket.onerror = () => undefined;
  try {
    socket.close();
  } catch {
    // Already closed; nothing to release.
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not open the connection';
}
