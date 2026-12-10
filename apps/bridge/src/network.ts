/**
 * Every connection the bridge opens goes through `localLookup`, which re-checks the address
 * each time a name is resolved. Checking only when a device is added isn't enough: a name
 * can be re-pointed later (DNS rebinding) and the bridge would follow it off the home network.
 */
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { isIP } from 'node:net';

/** IPv6 link-local (fe80::/10). Linux devices advertise one next to their IPv4 address; it's never used to connect. */
export function isLinkLocalIPv6(address: string): boolean {
  return isIP(address) === 6 && /^fe[89ab][0-9a-f]:/i.test(address);
}

/**
 * Drop IPv6 link-local answers, which only say the device is on this link. Whatever is left
 * must all be on the home network, so a name with any public address is still refused.
 */
export function usableAddresses(addresses: readonly string[]): readonly string[] | null {
  const usable = addresses.filter((address) => !isLinkLocalIPv6(address));
  return usable.length > 0 && usable.every(isLocalAddress) ? usable : null;
}

/** Addresses on this computer or the home network: RFC 1918, IPv6 unique-local and loopback. IPv4 link-local (cloud metadata) is excluded. */
export function isLocalAddress(address: string): boolean {
  if (address === '::1') return true;
  if (isIP(address) === 6) return /^f[cd][0-9a-f]{2}:/i.test(address);
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b !== undefined && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

export class NotLocalError extends Error {}

/** A drop-in for dns.lookup that refuses any answer outside the home network. */
export function localLookup(hostname: string, options: LookupOptions | LookupCallback, maybeCallback?: LookupCallback): void {
  const callback = (typeof options === 'function' ? options : maybeCallback) as LookupCallback;
  const opts: LookupOptions = typeof options === 'function' ? {} : options;
  dnsLookup(hostname, { ...opts, all: true }, (error, addresses) => {
    if (error) return callback(error, opts.all ? [] : '', undefined);
    const keep = usableAddresses(addresses.map((entry) => entry.address));
    if (!keep) return callback(new NotLocalError(`${hostname} isn't on your home network`), opts.all ? [] : '', undefined);
    const usable = addresses.filter((entry) => keep.includes(entry.address));
    if (opts.all) return callback(null, usable);
    const first = usable[0] as LookupAddress;
    return callback(null, first.address, first.family);
  });
}

/** Ports the bridge will contact: the devices' own, plus the simulator's on this computer. */
export const DEVICE_PORTS: readonly number[] = [80, 7125, 1883];
export const SIMULATOR_PORTS = { min: 18081, max: 18099 } as const;

export function isAllowedPort(port: number | null, address: string): boolean {
  if (port === null || DEVICE_PORTS.includes(port)) return true;
  const loopback = address === '::1' || address.startsWith('127.');
  return loopback && port >= SIMULATOR_PORTS.min && port <= SIMULATOR_PORTS.max;
}
