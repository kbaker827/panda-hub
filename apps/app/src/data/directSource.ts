import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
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
  FirmwareManager,
  HistoryRecorder,
  createLink,
  isDeviceRecord,
  mapLimited,
  neighbours,
  probeAny,
  probeScanned,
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
const PROBE_TIMEOUT_MS = 2000;
const SCAN_CONCURRENCY = 24;

const socketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

const fetchFn: FetchLike = (url, init) => fetch(url, init);

/** Phones speak WebSocket and HTTP to devices directly. MQTT (Panda Sense Pro) needs the bridge. */
const transports: TransportDeps = { socketFactory, fetch: fetchFn, mqtt: null };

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

/**
 * The phone's own addresses. expo-network alone isn't enough: on an iPhone it returns whichever connection
 * is listed last, which can be a USB cable link instead of Wi-Fi.
 */
async function ownAddresses(): Promise<readonly (string | null)[]> {
  const wifi = NetInfo.fetch('wifi').then(({ details }) =>
    details && 'ipAddress' in details && typeof details.ipAddress === 'string' ? details.ipAddress : null,
  );
  return Promise.all([wifi.catch(() => null), Network.getIpAddressAsync().catch(() => null)]);
}

/** Everything on the phone's /24, plus the devices' default hostnames and anything saved. */
async function scanFromPhone(savedHosts: readonly string[]): Promise<readonly ProbeResult[]> {
  const subnet = neighbours(await ownAddresses());
  const hosts = [...new Set([...DEFAULT_HOSTNAMES, ...savedHosts, ...subnet])];
  const results = await mapLimited(hosts, SCAN_CONCURRENCY, (host) => probeScanned(transports, host, PROBE_TIMEOUT_MS));
  searchedNetwork = subnet.length > 0;
  return results.filter((result): result is ProbeResult => result !== null);
}

/** False when the last scan could only try default names, because the phone had no home network address. */
let searchedNetwork = true;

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
  const firmware = new FirmwareManager({ fetch: (url, init) => fetch(url, init), device: (id) => registry.get(id), enabled: true });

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
      if (!searchedNetwork) {
        throw new Error("Panda Hub couldn't search your whole network. Connect this phone to your home Wi-Fi and search again, or add devices by address.");
      }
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
    firmware: (id, force) => firmware.status(id, force),
    installFirmware: (id, version) => firmware.install(id, version),
    async send(id, commands) {
      await registry.send(id, commands);
    },
  };
}
