/**
 * Finding and connecting to every kind of device, whatever its transport.
 * The WebSocket devices answer a probe with their state; the others are recognised
 * by the shape of their HTTP or MQTT replies.
 */
import { PandaConnection, normalizeHost, type SocketFactory } from './connection';
import { getPath, isObject, readNumber, readString, type JsonObject } from './envelope';
import { catalogEntry, type DeviceKind } from './catalog';
import { fetchJson, fetchText, MqttLink, PollingLink, type DeviceLink, type FetchLike, type MqttFactory } from './links';
import { readPwrOverHttp, writePwrOverHttp } from './devices/pwr';
import { readDragonBreathOverHttp } from './devices/dragonbreath';
import { moonrakerBaseUrl, createU1Reader, readU1OverHttp } from './devices/u1';
import { SENSE_PRO_TOPIC } from './devices/sensepro';
import type { DeviceRecord, ProbeResult } from './registry';
import { probeWith } from './registry';

export interface TransportDeps {
  readonly socketFactory: SocketFactory;
  readonly fetch: FetchLike;
  /** Only the bridge can speak MQTT; phones and browsers pass null. */
  readonly mqtt: MqttFactory | null;
  readonly pollMs?: number;
}

function hostOnly(host: string): string {
  return host.replace(/:\d+$/, '');
}

function hasPort(host: string): boolean {
  return /:\d+$/.test(host);
}

/** Panda PWR answers GET /update_ele_data with its electrical readings. */
export async function probePwr(fetchFn: FetchLike, host: string, timeoutMs: number): Promise<ProbeResult | null> {
  try {
    const snapshot = await readPwrOverHttp(fetchFn, host, timeoutMs);
    return getPath(snapshot, 'ele.power_state') === undefined ? null : { host, kind: 'pwr', snapshot };
  } catch {
    return null;
  }
}

/** DragonBreath says what it is at /api/v2/info. */
export async function probeDragonBreath(fetchFn: FetchLike, host: string, timeoutMs: number): Promise<ProbeResult | null> {
  try {
    const info = await fetchJson(fetchFn, `http://${host}/api/v2/info`, timeoutMs);
    if (readString(info, 'project')?.toLowerCase() !== 'dragonbreath') return null;
    return { host, kind: 'dragonbreath', snapshot: await readDragonBreathOverHttp(fetchFn, host, timeoutMs) };
  } catch {
    return null;
  }
}

/** Many Klipper printers run Moonraker. The U1 names itself; firmware that doesn't is recognised by its
 * four extruders. Moonraker answers {} for an extruder the printer doesn't have, so look for a temperature. */
async function isSnapmakerU1(fetchFn: FetchLike, host: string, timeoutMs: number, snapshot: JsonObject): Promise<boolean> {
  const about = await fetchJson(fetchFn, `${moonrakerBaseUrl(host)}/machine/system_info`, timeoutMs).catch(() => ({}));
  const type = readString(about, 'result.system_info.product_info.machine_type');
  return type === null ? readNumber(snapshot, 'extruder3.temperature') !== null : /snapmaker.*u1/i.test(type);
}

/** A Snapmaker U1 runs Moonraker; /server/info names the Klipper state. */
export async function probeMoonraker(fetchFn: FetchLike, host: string, timeoutMs: number): Promise<ProbeResult | null> {
  try {
    const info = await fetchJson(fetchFn, `${moonrakerBaseUrl(host)}/server/info`, timeoutMs);
    if (!isObject(getPath(info, 'result'))) return null;
    const snapshot = await readU1OverHttp(fetchFn, host, timeoutMs);
    if (!(await isSnapmakerU1(fetchFn, host, timeoutMs, snapshot))) return null;
    return { host: hasPort(host) ? host : `${host}:7125`, kind: 'u1', snapshot };
  } catch {
    return null;
  }
}

/** Panda Touch has a web page; its title is the only sign of what it is (unconfirmed). */
export async function probeTouch(fetchFn: FetchLike, host: string, timeoutMs: number): Promise<ProbeResult | null> {
  try {
    const page = await fetchText(fetchFn, `http://${host}/`, timeoutMs);
    return /panda\s*touch/i.test(page.slice(0, 4096)) ? { host, kind: 'touch', snapshot: { web: { reachable: true } } } : null;
  } catch {
    return null;
  }
}

/** Panda Sense Pro publishes to its own broker; wait for one reading. */
export function probeSensePro(mqtt: MqttFactory, host: string, timeoutMs: number): Promise<ProbeResult | null> {
  return new Promise((resolve) => {
    const port = hasPort(host) ? host : `${host}:1883`;
    const link = new MqttLink(`mqtt://${port}`, SENSE_PRO_TOPIC, mqtt);
    let done = false;
    const finish = (result: ProbeResult | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      link.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const unsubscribe = link.subscribe((snapshot) => {
      if (snapshot.lastMessageAt !== null) finish({ host: port, kind: 'sensepro', snapshot: snapshot.state });
    });
    link.connect();
  });
}

/**
 * Find out what answers at an address. A port in the address picks the transport;
 * without one, try the WebSocket devices first, then the HTTP ones.
 */
export async function probeAny(deps: TransportDeps, hostInput: string, timeoutMs = 2500): Promise<ProbeResult | null> {
  let host: string;
  try {
    host = normalizeHost(hostInput);
  } catch {
    return null;
  }
  const port = host.match(/:(\d+)$/)?.[1];
  if (port === '7125') return probeMoonraker(deps.fetch, host, timeoutMs);
  if (port === '1883') return deps.mqtt ? probeSensePro(deps.mqtt, host, timeoutMs) : null;
  return (
    (await probeWith(deps.socketFactory, host, timeoutMs)) ??
    (await probePwr(deps.fetch, host, timeoutMs)) ??
    (await probeDragonBreath(deps.fetch, host, timeoutMs)) ??
    (port ? await probeMoonraker(deps.fetch, host, timeoutMs) : null) ??
    (await probeTouch(deps.fetch, host, timeoutMs))
  );
}

/**
 * Check one address during a scan from a phone, which can't test for open ports first.
 * Most addresses are empty and only time out, so the web page checks run only where port 80 answered,
 * one after another: these devices handle few connections at once.
 */
export async function probeScanned(deps: TransportDeps, host: string, timeoutMs: number): Promise<ProbeResult | null> {
  if (hasPort(host)) return probeAny(deps, host, timeoutMs);
  const started = Date.now();
  let answered = false;
  const timed = async (probe: Promise<ProbeResult | null>) => {
    const result = await probe;
    if (Date.now() - started < timeoutMs * 0.95) answered = true;
    return result;
  };
  const [ws, pwr, u1] = await Promise.all([
    timed(probeWith(deps.socketFactory, host, timeoutMs)),
    timed(probePwr(deps.fetch, host, timeoutMs)),
    probeMoonraker(deps.fetch, `${host}:7125`, timeoutMs),
  ]);
  const found = ws ?? pwr ?? u1;
  if (found || !answered) return found;
  // Something is there, so it's worth waiting longer for a slow reply.
  return (await probeDragonBreath(deps.fetch, host, timeoutMs * 2)) ?? (await probeTouch(deps.fetch, host, timeoutMs * 2));
}

/** Open the right kind of live link for a saved device. */
export function createLink(deps: TransportDeps, record: DeviceRecord): DeviceLink {
  const pollMs = deps.pollMs ?? 5000;
  switch (catalogEntry(record.kind).transport) {
    case 'pwr':
      return new PollingLink({
        intervalMs: pollMs,
        read: () => readPwrOverHttp(deps.fetch, record.host),
        write: (commands) => writePwrOverHttp(deps.fetch, record.host, commands),
      });
    case 'moonraker':
      return new PollingLink({ intervalMs: pollMs, read: createU1Reader(deps.fetch, record.host) });
    case 'dragonbreath':
      return new PollingLink({ intervalMs: pollMs, read: () => readDragonBreathOverHttp(deps.fetch, record.host) });
    case 'web':
      return new PollingLink({
        intervalMs: pollMs * 6,
        read: async (): Promise<JsonObject> => {
          await fetchText(deps.fetch, `http://${record.host}/`, 4000);
          return { web: { reachable: true } };
        },
      });
    case 'mqtt': {
      const host = hasPort(record.host) ? record.host : `${hostOnly(record.host)}:1883`;
      return new MqttLink(`mqtt://${host}`, SENSE_PRO_TOPIC, deps.mqtt);
    }
    default:
      return new PandaConnection(record.host, deps.socketFactory);
  }
}

export function isDeviceKind(value: unknown): value is DeviceKind {
  return typeof value === 'string' && catalogEntry(value as DeviceKind).kind === value;
}
