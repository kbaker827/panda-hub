import { OfflineError, type ConnectionSnapshot } from './connection';
import { isObject, mergeState, parseMessage, type Command, type JsonObject } from './envelope';

/** A live view of one device, whatever the transport. PandaConnection (WebSocket) implements it too. */
export interface DeviceLink {
  readonly current: ConnectionSnapshot;
  subscribe(listener: (snapshot: ConnectionSnapshot) => void): () => void;
  connect(): void;
  /**
   * Throws OfflineError when the device isn't reachable, or ReadOnlyError when it takes no commands.
   * Links that wait for the device's answer return a promise that rejects with CommandError when the device refuses.
   */
  send(commands: readonly Command[]): void | Promise<void>;
  close(): void;
}

export type FetchLike = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export class ReadOnlyError extends Error {}

/** The device was reachable but the command didn't go through. */
export class CommandError extends Error {}

/** GET a URL with a timeout. Resolves to the body text; rejects on network errors, timeouts and non-2xx answers. */
export async function fetchText(fetchFn: FetchLike, url: string, timeoutMs: number, init: Parameters<FetchLike>[1] = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(fetchFn: FetchLike, url: string, timeoutMs: number): Promise<JsonObject> {
  const parsed = parseMessage(await fetchText(fetchFn, url, timeoutMs));
  if (!parsed) throw new Error(`${url} did not return a JSON object`);
  return parsed;
}

type Listener = (snapshot: ConnectionSnapshot) => void;

abstract class BaseLink implements DeviceLink {
  protected snapshot: ConnectionSnapshot = { status: 'idle', state: {}, lastMessageAt: null, error: null };
  private listeners: readonly Listener[] = [];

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

  abstract connect(): void;
  abstract send(commands: readonly Command[]): void | Promise<void>;
  abstract close(): void;

  protected update(change: Partial<ConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener(this.snapshot));
  }
}

export interface PollingOptions {
  readonly intervalMs?: number;
  readonly now?: () => number;
  /** Fetches the device's whole state. */
  readonly read: () => Promise<JsonObject>;
  /** Sends commands; omit for read-only devices. */
  readonly write?: (commands: readonly Command[]) => Promise<void>;
}

/** A live device goes offline only after this many polls in a row fail, so one slow reply doesn't block commands. */
export const POLL_FAILURES_BEFORE_OFFLINE = 3;

/** For devices with an HTTP API: poll for state, and poll again right after a command. */
export class PollingLink extends BaseLink {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private inFlight = false;
  /** A command landed while a poll was running, so that poll's answer may be stale: poll again when it finishes. */
  private pollAgain = false;
  private failures = 0;
  private readonly intervalMs: number;
  private readonly now: () => number;

  constructor(private readonly options: PollingOptions) {
    super();
    this.intervalMs = options.intervalMs ?? 5000;
    this.now = options.now ?? Date.now;
  }

  connect(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.failures = 0;
    this.update({ status: 'connecting' });
    void this.poll();
  }

  send(commands: readonly Command[]): Promise<void> {
    const write = this.options.write;
    if (!write) throw new ReadOnlyError('This device only reports its state; it takes no commands');
    if (this.snapshot.status !== 'open') throw new OfflineError('The device is offline. Try again once it reconnects.');
    return write(commands).then(
      () => {
        void this.poll();
      },
      (error: unknown) => {
        const message = `The device didn't accept the command: ${error instanceof Error ? error.message : 'unknown error'}`;
        this.update({ error: message });
        void this.poll();
        throw new CommandError(message);
      },
    );
  }

  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.update({ status: 'closed' });
  }

  private async poll(): Promise<void> {
    if (this.stopped) return;
    if (this.inFlight) {
      this.pollAgain = true;
      return;
    }
    this.inFlight = true;
    this.pollAgain = false;
    if (this.timer) clearTimeout(this.timer);
    try {
      const state = await this.options.read();
      this.failures = 0;
      if (!this.stopped && !this.pollAgain) this.update({ status: 'open', state, lastMessageAt: this.now(), error: null });
    } catch (error) {
      this.failures += 1;
      const message = error instanceof Error ? error.message : 'Unreachable';
      const goOffline = this.snapshot.status !== 'open' || this.failures >= POLL_FAILURES_BEFORE_OFFLINE;
      if (!this.stopped) this.update(goOffline ? { status: 'closed', error: message } : { error: message });
    } finally {
      this.inFlight = false;
      if (!this.stopped) {
        if (this.pollAgain) void this.poll();
        else this.timer = setTimeout(() => void this.poll(), this.intervalMs);
      }
    }
  }
}

/** The slice of an MQTT client this library needs. The bridge passes mqtt.js; tests pass a fake. */
export interface MqttClientLike {
  on(event: 'connect' | 'close' | 'error' | 'message', listener: (...args: never[]) => void): unknown;
  subscribe(topic: string): unknown;
  end(force?: boolean): unknown;
}

export type MqttFactory = (url: string) => MqttClientLike;

/** For devices that publish readings to their own MQTT broker (Panda Sense Pro). Read-only. */
export class MqttLink extends BaseLink {
  private client: MqttClientLike | null = null;

  constructor(
    private readonly url: string,
    private readonly topic: string,
    private readonly factory: MqttFactory | null,
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  connect(): void {
    if (this.client) return;
    if (!this.factory) {
      this.update({ status: 'closed', error: 'This device needs the Panda Hub bridge, which can read MQTT' });
      return;
    }
    this.update({ status: 'connecting' });
    let client: MqttClientLike;
    try {
      client = this.factory(this.url);
    } catch (error) {
      this.update({ status: 'closed', error: error instanceof Error ? error.message : 'Could not connect' });
      return;
    }
    this.client = client;
    // Events from a client this link has already closed must not touch the current one.
    const current = () => this.client === client;
    client.on('connect', () => {
      if (!current()) return;
      client.subscribe(this.topic);
      this.update({ status: 'open', error: null });
    });
    client.on('message', ((topic: string, payload: { toString(): string }) => {
      if (!current() || topic !== this.topic) return;
      const message = parseMessage(payload.toString());
      const data = message && isObject(message.data) ? message.data : message;
      if (data) this.update({ state: mergeState(this.snapshot.state, { sensor: data }), lastMessageAt: this.now() });
    }) as (...args: never[]) => void);
    client.on('close', () => {
      if (current()) this.update({ status: 'closed' });
    });
    client.on('error', ((error: Error) => {
      if (current()) this.update({ error: error.message });
    }) as (...args: never[]) => void);
  }

  send(): void {
    throw new ReadOnlyError('This device only reports its readings; it takes no commands');
  }

  close(): void {
    this.client?.end(true);
    this.client = null;
    this.update({ status: 'closed' });
  }
}
