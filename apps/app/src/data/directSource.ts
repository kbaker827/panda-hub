import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import {
  DEFAULT_HOSTNAMES,
  DeviceRegistry,
  isDeviceRecord,
  mapLimited,
  probeWith,
  type DeviceRecord,
  type DeviceView,
  type ProbeResult,
  type RecordStore,
  type SocketFactory,
  type SocketLike,
} from '@panda-hub/core';
import type { DeviceSource } from './source';

const STORAGE_KEY = 'panda-hub/devices/v1';
const PROBE_TIMEOUT_MS = 1500;
const SCAN_CONCURRENCY = 24;

const socketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

const storage: RecordStore = {
  async load() {
    const text = await AsyncStorage.getItem(STORAGE_KEY);
    if (!text) return [];
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter(isDeviceRecord) : [];
  },
  async save(records: readonly DeviceRecord[]) {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  },
};

function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  const [a, b] = parts;
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false;
  return a === 10 || (a === 172 && b !== undefined && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Everything on the phone's /24, plus the devices' default hostnames and anything saved. */
async function scanFromPhone(savedHosts: readonly string[]): Promise<readonly ProbeResult[]> {
  const ip = await Network.getIpAddressAsync();
  const subnet = isPrivateIPv4(ip)
    ? Array.from({ length: 254 }, (_, index) => `${ip.split('.').slice(0, 3).join('.')}.${index + 1}`).filter((host) => host !== ip)
    : [];
  const hosts = [...new Set([...DEFAULT_HOSTNAMES, ...savedHosts, ...subnet])];
  const results = await mapLimited(hosts, SCAN_CONCURRENCY, (host) => probeWith(socketFactory, host, PROBE_TIMEOUT_MS));
  return results.filter((result): result is ProbeResult => result !== null);
}

/** Phones and tablets: connect straight to each device over the local network. */
export function createDirectSource(): DeviceSource {
  const registry = new DeviceRegistry({
    store: storage,
    socketFactory,
    probe: (host) => probeWith(socketFactory, host, 3000),
    scan: scanFromPhone,
  });
  let listeners: readonly ((devices: readonly DeviceView[]) => void)[] = [];
  const notify = () => {
    const devices = registry.list();
    listeners.forEach((listener) => listener(devices));
  };
  let unsubscribe: (() => void) | null = null;

  return {
    kind: 'direct',
    async start() {
      unsubscribe = registry.onChange(notify);
      await registry.start();
      notify();
    },
    stop() {
      unsubscribe?.();
      registry.stop();
    },
    subscribe(listener) {
      listeners = [...listeners, listener];
      listener(registry.list());
      return () => {
        listeners = listeners.filter((item) => item !== listener);
      };
    },
    async add(host) {
      const device = await registry.add(host);
      notify();
      return device;
    },
    async scan() {
      const devices = await registry.scan();
      notify();
      return devices;
    },
    async remove(id) {
      await registry.remove(id);
      notify();
    },
    async send(id, commands) {
      registry.send(id, commands);
    },
  };
}
