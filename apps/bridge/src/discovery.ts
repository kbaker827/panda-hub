import { Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import { DEFAULT_HOSTNAMES, mapLimited, probeWith, type ProbeResult, type SocketFactory, type SocketLike } from '@panda-hub/core';

export const nodeSocketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

export interface ScanOptions {
  readonly portTimeoutMs?: number;
  readonly probeTimeoutMs?: number;
  readonly concurrency?: number;
  /** Extra hosts to try, e.g. ones the user saved before. */
  readonly extraHosts?: readonly string[];
  readonly interfaces?: ReturnType<typeof networkInterfaces>;
}

export function probe(host: string, timeoutMs = 2500): Promise<ProbeResult | null> {
  return probeWith(nodeSocketFactory, host, timeoutMs);
}

/** Quick TCP check so the scan only opens WebSockets to hosts with something on port 80. */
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

/** Try the default hostnames, any saved hosts, then every address on the local subnets. */
export async function scan(options: ScanOptions = {}): Promise<readonly ProbeResult[]> {
  const portTimeout = options.portTimeoutMs ?? 400;
  const probeTimeout = options.probeTimeoutMs ?? 2500;
  const concurrency = options.concurrency ?? 64;
  const named = [...DEFAULT_HOSTNAMES, ...(options.extraHosts ?? [])];
  const subnet = subnetHosts(options.interfaces ?? networkInterfaces());

  const namedResults = await mapLimited(named, concurrency, (host) => probe(host, probeTimeout));
  const open = await mapLimited(subnet, concurrency, async (host) => ((await portOpen(host, 80, portTimeout)) ? host : null));
  const subnetResults = await mapLimited(
    open.filter((host): host is string => host !== null),
    concurrency,
    (host) => probe(host, probeTimeout),
  );

  const found = new Map<string, ProbeResult>();
  for (const result of [...namedResults, ...subnetResults]) {
    if (result && !found.has(result.host)) found.set(result.host, result);
  }
  return [...found.values()];
}
