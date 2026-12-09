import { Socket, createConnection } from 'node:net';
import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import mqtt from 'mqtt';
import { Agent, fetch as undiciFetch } from 'undici';
import { localLookup } from './network.js';
import {
  DEFAULT_HOSTNAMES,
  createLink,
  mapLimited,
  probeAny,
  type DeviceLink,
  type DeviceRecord,
  type FetchLike,
  type MqttClientLike,
  type MqttFactory,
  type ProbeResult,
  type SocketFactory,
  type SocketLike,
  type TransportDeps,
} from '@panda-hub/core';

// Every outgoing connection resolves names through localLookup, so a re-pointed name can't lead off the home network.
export const nodeSocketFactory: SocketFactory = (url) => new WebSocket(url, { lookup: localLookup } as WebSocket.ClientOptions) as unknown as SocketLike;

const localAgent = new Agent({ connect: { lookup: localLookup } });

/** Devices never need redirects, and following one could lead the bridge off the home network. */
export const nodeFetch: FetchLike = async (url, init) => undiciFetch(url, { ...init, redirect: 'error', dispatcher: localAgent });

/** mqtt.connect() doesn't pass a custom lookup to the socket, so build the TCP stream here. */
export const nodeMqttFactory: MqttFactory = (url) => {
  const target = new URL(url);
  const port = Number(target.port || 1883);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const stream = () => createConnection({ host, port, lookup: localLookup });
  return new mqtt.MqttClient(stream, {
    protocolVersion: 4,
    connectTimeout: 4000,
    reconnectPeriod: 5000,
    clientId: `panda-hub-${Math.random().toString(16).slice(2, 10)}`,
  }) as unknown as MqttClientLike;
};

export const nodeTransports: TransportDeps = { socketFactory: nodeSocketFactory, fetch: nodeFetch, mqtt: nodeMqttFactory };

/** The ports each kind of device listens on, checked before probing a scanned address. */
export const SCAN_PORTS = [80, 7125, 1883] as const;

export interface ScanOptions {
  readonly portTimeoutMs?: number;
  readonly probeTimeoutMs?: number;
  readonly concurrency?: number;
  /** Extra hosts to try, e.g. ones the user saved before. */
  readonly extraHosts?: readonly string[];
  readonly interfaces?: ReturnType<typeof networkInterfaces>;
  readonly transports?: TransportDeps;
}

export function probe(host: string, timeoutMs = 2500, transports: TransportDeps = nodeTransports): Promise<ProbeResult | null> {
  return probeAny(transports, host, timeoutMs);
}

export function openLink(record: DeviceRecord, transports: TransportDeps = nodeTransports): DeviceLink {
  return createLink(transports, record);
}

/** Quick TCP check so the scan only probes hosts with something listening. */
export function portOpen(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket();
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

function isPrivateIPv4(address: string): boolean {
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b !== undefined && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Every address on the /24 of each private IPv4 interface. Larger subnets are capped at their /24. */
export function subnetHosts(interfaces: ReturnType<typeof networkInterfaces>): readonly string[] {
  const hosts = new Set<string>();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || !isPrivateIPv4(entry.address)) continue;
      const prefix = entry.address.split('.').slice(0, 3).join('.');
      for (let last = 1; last < 255; last += 1) {
        const candidate = `${prefix}.${last}`;
        if (candidate !== entry.address) hosts.add(candidate);
      }
    }
  }
  return [...hosts];
}

/** Port 80 is probed as a bare address; the others keep their port so the probe knows what to try. */
function target(host: string, port: number): string {
  return port === 80 ? host : `${host}:${port}`;
}

/** Try the default hostnames, any saved hosts, then every listening port on the local subnets. */
export async function scan(options: ScanOptions = {}): Promise<readonly ProbeResult[]> {
  const portTimeout = options.portTimeoutMs ?? 400;
  const probeTimeout = options.probeTimeoutMs ?? 2500;
  const concurrency = options.concurrency ?? 64;
  const transports = options.transports ?? nodeTransports;
  const named = [...DEFAULT_HOSTNAMES, ...(options.extraHosts ?? [])];
  const candidates = subnetHosts(options.interfaces ?? networkInterfaces()).flatMap((host) => SCAN_PORTS.map((port) => ({ host, port })));

  const namedResults = await mapLimited(named, concurrency, (host) => probe(host, probeTimeout, transports));
  const open = await mapLimited(candidates, concurrency, async ({ host, port }) =>
    (await portOpen(host, port, portTimeout)) ? target(host, port) : null,
  );
  const subnetResults = await mapLimited(
    open.filter((host): host is string => host !== null),
    concurrency,
    (host) => probe(host, probeTimeout, transports),
  );

  const found = new Map<string, ProbeResult>();
  for (const result of [...namedResults, ...subnetResults]) {
    if (result && !found.has(result.host)) found.set(result.host, result);
  }
  return [...found.values()];
}
