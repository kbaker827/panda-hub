import type { Alert, AlertSettings, Automation, Command, DeviceView, FirmwareStatus, HistorySeries } from '@panda-hub/core';
import type { DeviceSource, UpdateInfo } from './source';

export interface BridgeSettings {
  readonly url: string;
  readonly token: string;
}

const SETTINGS_KEY = 'panda-hub/bridge/v1';
const RECONNECT_MS = 3000;

/** The bridge URL: the build-time setting, else the site that served the page (the bridge itself). */
export function loadBridgeSettings(): BridgeSettings {
  const fallback = process.env.EXPO_PUBLIC_BRIDGE_URL ?? (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8787');
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(SETTINGS_KEY) : null;
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<BridgeSettings>;
      return { url: parsed.url || fallback, token: parsed.token ?? '' };
    }
  } catch {
    // Unreadable settings: use the defaults.
  }
  return { url: fallback, token: '' };
}

export function saveBridgeSettings(settings: BridgeSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

class BridgeError extends Error {}

/** Browsers: talk to the bridge's HTTP API and listen on its events socket. */
export function createBridgeSource(settings: BridgeSettings): DeviceSource {
  const base = settings.url.replace(/\/+$/, '');
  let devices: ReadonlyMap<string, DeviceView> = new Map();
  let listeners: readonly ((devices: readonly DeviceView[]) => void)[] = [];
  let socket: WebSocket | null = null;
  let generation = 0;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let alertListeners: readonly ((alert: Alert, notify: boolean) => void)[] = [];

  const sorted = () => [...devices.values()].sort((a, b) => a.name.localeCompare(b.name));
  const notify = () => {
    const list = sorted();
    listeners.forEach((listener) => listener(list));
  };
  const replaceAll = (list: readonly DeviceView[]) => {
    devices = new Map(list.map((device) => [device.id, device]));
    notify();
  };

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = { ...(init.body ? { 'Content-Type': 'application/json' } : {}) };
    if (settings.token) headers.Authorization = `Bearer ${settings.token}`;
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, { ...init, headers });
    } catch {
      throw new BridgeError(`Can't reach the bridge at ${base}. Is it running?`);
    }
    if (response.status === 204) return undefined as T;
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new BridgeError(body.error ?? `The bridge answered ${response.status}`);
    return body as T;
  }

  /** One events socket at a time; callbacks from an older one are ignored. Retries until stopped. */
  function listen() {
    if (stopped) return;
    generation += 1;
    const mine = generation;
    if (retry) clearTimeout(retry);
    retry = null;
    socket?.close();
    socket = null;
    const protocols = settings.token ? ['panda-hub', settings.token] : ['panda-hub'];
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/events`, protocols);
    } catch {
      retry = setTimeout(listen, RECONNECT_MS);
      return;
    }
    socket = ws;
    ws.onmessage = (event) => {
      if (mine !== generation) return;
      try {
        const message = JSON.parse(String(event.data)) as { type: string; devices?: DeviceView[]; device?: DeviceView; id?: string; alert?: Alert; notify?: boolean };
        if (message.type === 'alert' && message.alert) {
          const alert = message.alert;
          const pop = message.notify !== false;
          alertListeners.forEach((listener) => listener(alert, pop));
        }
        if (message.type === 'devices' && message.devices) replaceAll(message.devices);
        if (message.type === 'device' && message.device) {
          devices = new Map(devices).set(message.device.id, message.device);
          notify();
        }
        if (message.type === 'removed' && typeof message.id === 'string' && devices.has(message.id)) {
          const next = new Map(devices);
          next.delete(message.id);
          devices = next;
          notify();
        }
      } catch {
        // Ignore frames that aren't ours.
      }
    };
    ws.onclose = () => {
      if (mine === generation && !stopped) retry = setTimeout(listen, RECONNECT_MS);
    };
  }

  return {
    kind: 'bridge',
    /** The events socket sends the full list on connect and keeps retrying, so a bridge that starts later is picked up. */
    async start() {
      stopped = false;
      listen();
      const { devices: list } = await call<{ devices: DeviceView[] }>('/api/devices');
      replaceAll(list);
    },
    stop() {
      stopped = true;
      generation += 1;
      if (retry) clearTimeout(retry);
      retry = null;
      socket?.close();
      socket = null;
    },
    subscribe(listener) {
      listeners = [...listeners, listener];
      listener(sorted());
      return () => {
        listeners = listeners.filter((item) => item !== listener);
      };
    },
    async add(host) {
      const { device } = await call<{ device: DeviceView }>('/api/devices', { method: 'POST', body: JSON.stringify({ host }) });
      devices = new Map(devices).set(device.id, device);
      notify();
      return device;
    },
    async scan() {
      const { devices: list } = await call<{ devices: DeviceView[] }>('/api/scan', { method: 'POST' });
      replaceAll(list);
      return list;
    },
    async remove(id) {
      await call<void>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const next = new Map(devices);
      next.delete(id);
      devices = next;
      notify();
    },
    async rename(id, name) {
      const { device } = await call<{ device: DeviceView }>(`/api/devices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      });
      devices = new Map(devices).set(device.id, device);
      notify();
      return device;
    },
    /** Null when the bridge is too old to know about updates. */
    async checkForUpdate(force) {
      try {
        const { update } = await call<{ update: UpdateInfo }>(`/api/update${force ? '?refresh=1' : ''}`);
        return update;
      } catch {
        return null;
      }
    },
    async installUpdate() {
      await call<{ ok: boolean }>('/api/update/install', { method: 'POST' });
    },
    async firmware(id, force) {
      const { firmware } = await call<{ firmware: FirmwareStatus }>(`/api/devices/${encodeURIComponent(id)}/firmware${force ? '?refresh=1' : ''}`);
      return firmware;
    },
    async installFirmware(id, version) {
      const { firmware } = await call<{ firmware: FirmwareStatus }>(`/api/devices/${encodeURIComponent(id)}/firmware`, { method: 'POST', body: JSON.stringify({ version }) });
      return firmware;
    },
    async alertSettings() {
      const { settings: saved } = await call<{ settings: AlertSettings }>('/api/alert-settings');
      return saved;
    },
    async saveAlertSettings(next) {
      const { settings: saved } = await call<{ settings: AlertSettings }>('/api/alert-settings', { method: 'PUT', body: JSON.stringify({ settings: next }) });
      return saved;
    },
    async history(id) {
      const { history } = await call<{ history: HistorySeries[] }>(`/api/devices/${encodeURIComponent(id)}/history`);
      return history;
    },
    async alerts() {
      const { alerts } = await call<{ alerts: Alert[] }>('/api/alerts');
      return alerts;
    },
    onAlert(listener) {
      alertListeners = [...alertListeners, listener];
      return () => {
        alertListeners = alertListeners.filter((item) => item !== listener);
      };
    },
    async automations() {
      const { automations } = await call<{ automations: Automation[] }>('/api/automations');
      return automations;
    },
    async saveAutomations(automations) {
      const { automations: saved } = await call<{ automations: Automation[] }>('/api/automations', {
        method: 'PUT',
        body: JSON.stringify({ automations }),
      });
      return saved;
    },
    async send(id, commands: readonly Command[]) {
      await call(`/api/devices/${encodeURIComponent(id)}/commands`, { method: 'POST', body: JSON.stringify({ commands }) });
    },
  };
}
