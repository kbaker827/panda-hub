import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  AlertWatcher,
  DEFAULT_ALERT_SETTINGS,
  DEFAULT_HOSTNAMES,
  UpdateChecker,
  parseAlertSettings,
  shouldNotify,
  type Alert,
  type AlertSettings,
  DeviceRegistry,
  HistoryRecorder,
  createLink,
  isDeviceRecord,
  mapLimited,
  probeAny,
  probeMoonraker,
  probePwr,
  probeWith,
  type DeviceRecord,
  type FetchLike,
  type TransportDeps,
  type DeviceView,
  type ProbeResult,
  type RecordStore,
  type SocketFactory,
  type SocketLike,
} from '@panda-hub/core';
import type { DeviceSource } from './source';

const STORAGE_KEY = 'panda-hub/devices/v1';
const ALERT_SETTINGS_KEY = 'panda-hub/alert-settings/v1';
const RECENT_ALERTS = 50;

/** The release file for this phone: the APK on Android, the IPA on iPhone and iPad. */
function pickAsset(names: readonly string[]): string | null {
  const ending = Platform.OS === 'android' ? '-android.apk' : Platform.OS === 'ios' ? '.ipa' : null;
  return ending ? (names.find((name) => name.endsWith(ending)) ?? null) : null;
}

async function loadAlertSettings(): Promise<AlertSettings> {
  try {
    const text = await AsyncStorage.getItem(ALERT_SETTINGS_KEY);
    return text ? parseAlertSettings(JSON.parse(text)) : DEFAULT_ALERT_SETTINGS;
  } catch {
    return DEFAULT_ALERT_SETTINGS;
  }
}
const PROBE_TIMEOUT_MS = 1500;
const SCAN_CONCURRENCY = 24;

const socketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

const fetchFn: FetchLike = (url, init) => fetch(url, init);

/** Phones speak WebSocket and HTTP to devices directly. MQTT (Panda Sense Pro) needs the bridge. */
const transports: TransportDeps = { socketFactory, fetch: fetchFn, mqtt: null };

/**
 * WebSocket devices and Panda PWR on port 80, and a U1's Moonraker on 7125, checked at the same time.
 * A saved address that already has a port is probed as it is.
 */
async function probeHost(host: string): Promise<ProbeResult | null> {
  if (/:\d+$/.test(host)) return probeAny(transports, host, PROBE_TIMEOUT_MS);
  const [ws, pwr, u1] = await Promise.all([
    probeWith(socketFactory, host, PROBE_TIMEOUT_MS),
    probePwr(fetchFn, host, PROBE_TIMEOUT_MS),
    probeMoonraker(fetchFn, `${host}:7125`, PROBE_TIMEOUT_MS),
  ]);
  return ws ?? pwr ?? u1;
}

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
  const results = await mapLimited(hosts, SCAN_CONCURRENCY, probeHost);
  return results.filter((result): result is ProbeResult => result !== null);
}

/** Phones and tablets: connect straight to each device over the local network. */
export function createDirectSource(): DeviceSource {
  const registry = new DeviceRegistry({
    store: storage,
    socketFactory,
    createLink: (record) => createLink(transports, record),
    probe: (host) => probeAny(transports, host, 3000),
    scan: scanFromPhone,
  });
  let listeners: readonly ((devices: readonly DeviceView[]) => void)[] = [];
  const notify = () => {
    const devices = registry.list();
    listeners.forEach((listener) => listener(devices));
  };
  let unsubscribe: (() => void) | null = null;
  // Phones keep their own day of readings and watch for alerts while the app is open.
  const history = new HistoryRecorder();
  const watcher = new AlertWatcher();
  let recent: readonly Alert[] = [];
  let settings: AlertSettings = DEFAULT_ALERT_SETTINGS;
  const settingsLoaded = loadAlertSettings().then((loaded) => {
    settings = loaded;
  });
  let alertListeners: readonly ((alert: Alert, notify: boolean) => void)[] = [];
  watcher.onAlert((alert) => {
    recent = [alert, ...recent].slice(0, RECENT_ALERTS);
    const pop = shouldNotify(settings, alert);
    alertListeners.forEach((listener) => listener(alert, pop));
  });
  registry.onChange((device) => {
    history.record(device);
    watcher.update(device);
  });
  registry.onRemove((id) => {
    history.forget(id);
    watcher.forget(id);
  });
  // Phone apps come from GitHub releases, not a store, so they look there for updates.
  const updates = new UpdateChecker(Constants.expoConfig?.version ?? null, { enabled: true, pickAsset, userAgent: 'panda-hub-app' });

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
      watcher.stop();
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
    async rename(id, name) {
      const device = await registry.rename(id, name);
      notify();
      return device;
    },
    async history(id) {
      return history.get(id);
    },
    async alerts() {
      return recent;
    },
    onAlert(listener) {
      alertListeners = [...alertListeners, listener];
      return () => {
        alertListeners = alertListeners.filter((item) => item !== listener);
      };
    },
    async alertSettings() {
      await settingsLoaded;
      return settings;
    },
    async saveAlertSettings(next) {
      const checked = parseAlertSettings(next);
      await AsyncStorage.setItem(ALERT_SETTINGS_KEY, JSON.stringify(checked));
      settings = checked;
      return checked;
    },
    checkForUpdate: (force) => updates.check(force),
    async send(id, commands) {
      await registry.send(id, commands);
    },
  };
}
