import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { portOpen, probe, scan, subnetHosts } from '../src/discovery.js';
import { startFakeDevice, type FakeDeviceServer } from './helpers.js';

describe('subnetHosts', () => {
  it('lists the /24 of each private IPv4 interface, skipping itself, loopback and public addresses', () => {
    const hosts = subnetHosts({
      eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false } as never],
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true } as never],
      wan: [{ address: '8.8.4.4', family: 'IPv4', internal: false } as never],
      v6: [{ address: 'fe80::1', family: 'IPv6', internal: false } as never],
      vpn: [{ address: '172.20.0.5', family: 'IPv4', internal: false } as never],
      off: undefined,
    });
    expect(hosts).toHaveLength(253 * 2);
    expect(hosts).toContain('192.168.1.1');
    expect(hosts).not.toContain('192.168.1.20');
    expect(hosts).toContain('172.20.0.254');
    expect(hosts.some((host) => host.startsWith('8.8.'))).toBe(false);
  });

  it('includes 10.x networks', () => {
    expect(subnetHosts({ wlan: [{ address: '10.1.2.3', family: 'IPv4', internal: false } as never] })).toContain('10.1.2.1');
  });
});

describe('probe and scan', () => {
  let devices: FakeDeviceServer[] = [];
  afterEach(async () => {
    await Promise.all(devices.map((device) => device.close()));
    devices = [];
  });

  it('returns the first snapshot from a device', async () => {
    const device = await startFakeDevice({ settings: { cal_warehouse_temp: 30 } });
    devices.push(device);
    expect(await probe(device.host)).toEqual({ host: device.host, snapshot: { settings: { cal_warehouse_temp: 30 } } });
  });

  it('gives up when the device says nothing or nothing listens', async () => {
    const quiet = await startFakeDevice(null);
    devices.push(quiet);
    expect(await probe(quiet.host, 200)).toBeNull();
    expect(await probe('127.0.0.1:1', 500)).toBeNull();
  });

  it('checks whether a TCP port is open', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    expect(await portOpen('127.0.0.1', port, 500)).toBe(true);
    await new Promise((resolve) => server.close(resolve));
    expect(await portOpen('127.0.0.1', port, 500)).toBe(false);
  });

  it('finds saved hosts and drops duplicates', async () => {
    const device = await startFakeDevice({ settings: { rgb_info_mode: 1 } });
    devices.push(device);
    const results = await scan({ interfaces: {}, extraHosts: [device.host, device.host], probeTimeoutMs: 300 });
    expect(results.map((result) => result.host)).toEqual([device.host]);
  });
});
