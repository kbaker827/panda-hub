import { PandaConnection, normalizeHost, type ConnectionStatus, type SocketFactory } from './connection';
import { DEVICE_KINDS } from './catalog';
import type { DeviceLink } from './links';
import { parseMessage, readString, type Command, type JsonObject } from './envelope';
import { deriveDeviceId, displayName, identifyKind, readDevice, type DeviceKind, type DeviceState } from './identify';

/** What gets saved about a device between runs. */
export interface DeviceRecord {
  readonly id: string;
  readonly host: string;
  readonly kind: DeviceKind;
  readonly name: string;
  /** A name the user chose. It wins over the name the device reports. */
  readonly label?: string;
}

/** Longest name a user can give a device. */
export const MAX_LABEL_LENGTH = 60;

/** Everything a screen needs to show one device. */
export interface DeviceView extends DeviceRecord {
  readonly status: ConnectionStatus;
  readonly error: string | null;
  readonly lastMessageAt: number | null;
  readonly state: DeviceState;
  readonly raw: JsonObject;
}

export interface ProbeResult {
  readonly host: string;
  readonly snapshot: JsonObject;
  /** Set by probes that know what they found (HTTP and MQTT devices). WebSocket devices are identified from the snapshot. */
  readonly kind?: DeviceKind;
}

export interface RecordStore {
  load(): Promise<readonly DeviceRecord[]>;
  save(records: readonly DeviceRecord[]): Promise<void>;
}

export interface RegistryDeps {
  readonly store: RecordStore;
  readonly socketFactory: SocketFactory;
  /** Opens the live link for a device. Defaults to a WebSocket connection. */
  readonly createLink?: (record: DeviceRecord) => DeviceLink;
  readonly probe: (host: string) => Promise<ProbeResult | null>;
  /** Find devices on the network. Receives the saved hosts so it can check those too. */
  readonly scan: (savedHosts: readonly string[]) => Promise<readonly ProbeResult[]>;
}

export class NotFoundError extends Error {}

export function isDeviceRecord(value: unknown): value is DeviceRecord {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    typeof item.host === 'string' &&
    typeof item.name === 'string' &&
    (item.label === undefined || typeof item.label === 'string') &&
    DEVICE_KINDS.includes(item.kind as DeviceKind)
  );
}

/**
 * Connect to ws://<host>/ws and wait for the first message.
 * Panda devices send their state as soon as a client connects.
 */
export function probeWith(factory: SocketFactory, hostInput: string, timeoutMs = 2500): Promise<ProbeResult | null> {
  return new Promise((resolve) => {
    let host: string;
    try {
      host = normalizeHost(hostInput);
    } catch {
      resolve(null);
      return;
    }
    let settled = false;
    let socket: ReturnType<SocketFactory> | null = null;
    const finish = (result: ProbeResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (socket) {
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = () => undefined;
        try {
          socket.close();
        } catch {
          // Already closed.
        }
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      socket = factory(`ws://${host}/ws`);
    } catch {
      finish(null);
      return;
    }
    socket.onmessage = (event) => {
      const message = parseMessage(event.data);
      if (message) finish({ host, snapshot: message });
    };
    socket.onerror = () => finish(null);
    socket.onclose = () => finish(null);
  });
}

/** Run an async worker over items with at most `limit` in flight. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.max(0, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index] as T);
    }
  });
  await Promise.all(runners);
  return results;
}

function hostPart(host: string): string {
  return host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * A scan can find one device twice: by its default name (PandaBreath.local) and by its address.
 * Devices that report their own address give it away; keep the address and drop the name.
 */
export function dropNamedDuplicates(results: readonly ProbeResult[]): readonly ProbeResult[] {
  const addresses = new Set(results.map((result) => hostPart(result.host)).filter((host) => IPV4.test(host)));
  return results.filter((result) => {
    if (IPV4.test(hostPart(result.host))) return true;
    const reported = readString(result.snapshot, 'sta.ip', 'info.sta_ip', 'info.ip');
    return !(reported && addresses.has(reported));
  });
}

interface Entry {
  readonly record: DeviceRecord;
  readonly connection: DeviceLink;
}

type Listener = (device: DeviceView) => void;
type RemoveListener = (id: string) => void;

/** Trim a user's name for a device; empty means "use the device's own name". */
export function cleanLabel(input: string | null): string | undefined {
  // Collapse whitespace and drop control characters.
  const text = (input ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (text.length > MAX_LABEL_LENGTH) throw new RangeError(`Names can be at most ${MAX_LABEL_LENGTH} characters`);
  return text === '' ? undefined : text;
}

/** Keeps a live connection to every saved device and tells listeners when one changes. */
export class DeviceRegistry {
  private entries: ReadonlyMap<string, Entry> = new Map();
  private listeners: readonly Listener[] = [];
  private removeListeners: readonly RemoveListener[] = [];
  private saving: Promise<void> = Promise.resolve();
  private scanning: Promise<readonly DeviceView[]> | null = null;

  constructor(private readonly deps: RegistryDeps) {}

  async start(): Promise<void> {
    const records = await this.deps.store.load();
    records.forEach((record) => this.attach(record));
  }

  stop(): void {
    this.entries.forEach((entry) => entry.connection.close());
    this.entries = new Map();
  }

  onChange(listener: Listener): () => void {
    this.listeners = [...this.listeners, listener];
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  /** Called with a device's id after it is forgotten. */
  onRemove(listener: RemoveListener): () => void {
    this.removeListeners = [...this.removeListeners, listener];
    return () => {
      this.removeListeners = this.removeListeners.filter((item) => item !== listener);
    };
  }

  list(): readonly DeviceView[] {
    return [...this.entries.values()].map((entry) => this.view(entry)).sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): DeviceView {
    return this.view(this.entry(id));
  }

  /** Add a device by address. Fails if nothing that speaks the Panda protocol answers there. */
  async add(hostInput: string): Promise<DeviceView> {
    const host = normalizeHost(hostInput);
    const result = await this.deps.probe(host);
    if (!result) throw new NotFoundError(`No BIQU device answered at ${host}`);
    return this.adopt(result);
  }

  /** A scan sweeps the whole subnet, so callers asking at the same time share one. */
  scan(): Promise<readonly DeviceView[]> {
    if (!this.scanning) {
      this.scanning = this.runScan().finally(() => {
        this.scanning = null;
      });
    }
    return this.scanning;
  }

  private async runScan(): Promise<readonly DeviceView[]> {
    const savedHosts = [...this.entries.values()].map((entry) => entry.record.host);
    const results = dropNamedDuplicates(await this.deps.scan(savedHosts));
    for (const result of results) await this.adopt(result);
    return this.list();
  }

  async remove(id: string): Promise<void> {
    const entry = this.entry(id);
    entry.connection.close();
    const next = new Map(this.entries);
    next.delete(id);
    this.entries = next;
    this.removeListeners.forEach((listener) => listener(id));
    await this.persist();
  }

  /** Give a device a name of the user's choosing; null or blank goes back to the device's own name. */
  async rename(id: string, input: string | null): Promise<DeviceView> {
    const entry = this.entry(id);
    const label = cleanLabel(input);
    const { label: _old, ...rest } = entry.record;
    const record: DeviceRecord = label === undefined ? rest : { ...rest, label };
    const next: Entry = { record, connection: entry.connection };
    this.entries = new Map(this.entries).set(id, next);
    // The connection's listener looks the entry up by id, so it keeps working with the new record.
    const view = this.view(next);
    this.listeners.forEach((listener) => listener(view));
    await this.persist();
    return view;
  }

  /** Resolves once the command is sent (WebSocket) or the device accepted it (HTTP). */
  async send(id: string, commands: readonly Command[]): Promise<void> {
    await this.entry(id).connection.send(commands);
  }

  private async adopt(result: ProbeResult): Promise<DeviceView> {
    const id = deriveDeviceId(result.snapshot, result.host);
    const kind = result.kind ?? identifyKind(result.snapshot, result.host);
    const existing = this.entries.get(id);
    // Same device under another name (hostname vs IP), or still connected: keep what works.
    if (existing && (existing.record.host === result.host || existing.connection.current.status === 'open')) {
      return this.view(existing);
    }
    if (existing) existing.connection.close();
    const name = displayName(kind, result.snapshot);
    // A device that moved to a new address keeps the name the user gave it.
    const label = existing?.record.label;
    const record: DeviceRecord = label === undefined ? { id, host: result.host, kind, name } : { id, host: result.host, kind, name, label };
    const entry = this.attach(record);
    await this.persist();
    return this.view(entry);
  }

  private attach(record: DeviceRecord): Entry {
    const connection = this.deps.createLink ? this.deps.createLink(record) : new PandaConnection(record.host, this.deps.socketFactory);
    const entry: Entry = { record, connection };
    this.entries = new Map(this.entries).set(record.id, entry);
    connection.subscribe(() => {
      const current = this.entries.get(record.id);
      if (current?.connection !== connection) return;
      const view = this.view(current);
      this.listeners.forEach((listener) => listener(view));
    });
    connection.connect();
    return entry;
  }

  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new NotFoundError(`No device with id ${id}`);
    return entry;
  }

  private view({ record, connection }: Entry): DeviceView {
    const snapshot = connection.current;
    const hasState = Object.keys(snapshot.state).length > 0;
    const kind = hasState && record.kind === 'unknown' ? identifyKind(snapshot.state, record.host) : record.kind;
    return {
      id: record.id,
      host: record.host,
      kind,
      name: record.label ?? (hasState ? displayName(kind, snapshot.state) : record.name),
      label: record.label,
      status: snapshot.status,
      error: snapshot.error,
      lastMessageAt: snapshot.lastMessageAt,
      state: readDevice(kind, snapshot.state),
      raw: snapshot.state,
    };
  }

  /** Saves run one after another, each writing the list as it is when its turn comes. */
  private persist(): Promise<void> {
    const run = this.saving.then(() => this.deps.store.save([...this.entries.values()].map((entry) => entry.record)));
    this.saving = run.catch(() => undefined);
    return run;
  }
}
