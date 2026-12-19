/**
 * Turns device updates into alerts worth a notification: drying done, print finished or failed,
 * a heater sensor fault, or a device that has been offline for a while.
 */
import type { DeviceView } from './registry';

export type AlertKind = 'drying-done' | 'print-done' | 'print-failed' | 'sensor-fault' | 'offline' | 'automation';

export interface Alert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly title: string;
  readonly body: string;
  readonly at: number;
}

export interface AlertWatcherOptions {
  /** How long a device must stay offline before it counts. Short drops happen all the time on Wi-Fi. */
  readonly offlineAfterMs?: number;
  readonly now?: () => number;
}

type Listener = (alert: Alert) => void;

function sensorFault(device: DeviceView): string | null {
  return device.state.kind === 'breath' && (device.state.heaterSensor === 'open' || device.state.heaterSensor === 'short')
    ? device.state.heaterSensor
    : null;
}

export class AlertWatcher {
  private previous: ReadonlyMap<string, DeviceView> = new Map();
  private offlineTimers: ReadonlyMap<string, ReturnType<typeof setTimeout>> = new Map();
  private listeners: readonly Listener[] = [];
  private counter = 0;
  private readonly offlineAfterMs: number;
  private readonly now: () => number;

  constructor(options: AlertWatcherOptions = {}) {
    this.offlineAfterMs = options.offlineAfterMs ?? 120_000;
    this.now = options.now ?? Date.now;
  }

  onAlert(listener: Listener): () => void {
    this.listeners = [...this.listeners, listener];
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  /** Send an alert from elsewhere, e.g. an automation that switched something off. */
  emit(kind: AlertKind, device: Pick<DeviceView, 'id' | 'name'>, title: string, body: string): Alert {
    this.counter += 1;
    const alert: Alert = { id: `${this.now()}-${this.counter}`, kind, deviceId: device.id, deviceName: device.name, title, body, at: this.now() };
    this.listeners.forEach((listener) => listener(alert));
    return alert;
  }

  /** Feed every device update. */
  update(device: DeviceView): void {
    const before = this.previous.get(device.id);
    this.previous = new Map(this.previous).set(device.id, device);
    this.watchOffline(before, device);
    if (!before) return;
    this.compare(before, device);
  }

  forget(id: string): void {
    this.cancelOffline(id);
    const next = new Map(this.previous);
    next.delete(id);
    this.previous = next;
  }

  stop(): void {
    this.offlineTimers.forEach((timer) => clearTimeout(timer));
    this.offlineTimers = new Map();
  }

  private compare(before: DeviceView, now: DeviceView): void {
    const was = before.state;
    const is = now.state;
    const drying = (state: DeviceView['state']) => (state.kind === 'breath' || state.kind === 'dragonbreath' ? state.drying.running : null);
    if (drying(was) === true && drying(is) === false) {
      this.emit('drying-done', now, 'Drying finished', `${now.name} has finished drying filament.`);
    }
    const fault = sensorFault(now);
    if (fault && sensorFault(before) === null) {
      this.emit('sensor-fault', now, 'Heater sensor fault', `${now.name} reports its heater sensor is ${fault}. Check it before heating again.`);
    }
    if (was.kind === 'dragonbreath' && is.kind === 'dragonbreath' && is.faulted && !was.faulted) {
      this.emit('sensor-fault', now, 'Heater fault', `${now.name} shut its heater down${is.faultReason ? `: ${is.faultReason}` : ''}. Check it before heating again.`);
    }
    if (was.kind === 'u1' && is.kind === 'u1' && (was.printState === 'printing' || was.printState === 'paused')) {
      const file = is.filename ?? was.filename;
      if (is.printState === 'complete') {
        this.emit('print-done', now, 'Print finished', file ? `${now.name} finished ${file}.` : `${now.name} finished printing.`);
      } else if (is.printState === 'error' || is.printState === 'cancelled') {
        this.emit('print-failed', now, is.printState === 'error' ? 'Print failed' : 'Print cancelled', `${now.name} stopped${file ? ` printing ${file}` : ''}: ${is.printState}.`);
      }
    }
  }

  private watchOffline(before: DeviceView | undefined, now: DeviceView): void {
    if (now.status === 'open') {
      this.cancelOffline(now.id);
      return;
    }
    // Only a device that was online and then dropped counts; one that never connected is left alone.
    if (now.status !== 'closed' || before?.status !== 'open' || this.offlineTimers.has(now.id)) return;
    const timer = setTimeout(() => {
      this.offlineTimers = this.without(now.id);
      const latest = this.previous.get(now.id);
      if (latest && latest.status !== 'open') {
        this.emit('offline', latest, 'Device offline', `${latest.name} hasn't answered for ${Math.round(this.offlineAfterMs / 60_000)} minutes.`);
      }
    }, this.offlineAfterMs);
    this.offlineTimers = new Map(this.offlineTimers).set(now.id, timer);
  }

  private cancelOffline(id: string): void {
    const timer = this.offlineTimers.get(id);
    if (timer) clearTimeout(timer);
    if (timer) this.offlineTimers = this.without(id);
  }

  private without(id: string): ReadonlyMap<string, ReturnType<typeof setTimeout>> {
    const next = new Map(this.offlineTimers);
    next.delete(id);
    return next;
  }
}

export const ALERT_KINDS: readonly AlertKind[] = ['print-done', 'print-failed', 'drying-done', 'sensor-fault', 'offline', 'automation'];

/** Which alerts pop up as notifications. Every alert still shows in the app's recent list. */
export interface AlertSettings {
  readonly kinds: Readonly<Record<AlertKind, boolean>>;
  /** Devices whose alerts never notify. */
  readonly mutedDevices: readonly string[];
  /** No notifications between these local times ("HH:MM"); may run past midnight. Sensor faults still notify. */
  readonly quietHours: { readonly start: string; readonly end: string } | null;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  kinds: { 'print-done': true, 'print-failed': true, 'drying-done': true, 'sensor-fault': true, offline: true, automation: true },
  mutedDevices: [],
  quietHours: null,
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class AlertSettingsError extends Error {}

/** Check settings sent by the app; missing kinds keep their default. */
export function parseAlertSettings(value: unknown): AlertSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new AlertSettingsError('Send alert settings');
  const input = value as Record<string, unknown>;
  const kindsInput = (typeof input.kinds === 'object' && input.kinds !== null ? input.kinds : {}) as Record<string, unknown>;
  const kinds = Object.fromEntries(
    ALERT_KINDS.map((kind) => {
      const on = kindsInput[kind];
      if (on !== undefined && typeof on !== 'boolean') throw new AlertSettingsError(`${kind} must be true or false`);
      return [kind, on ?? DEFAULT_ALERT_SETTINGS.kinds[kind]];
    }),
  ) as Record<AlertKind, boolean>;
  const muted = input.mutedDevices ?? [];
  if (!Array.isArray(muted) || muted.length > 200 || !muted.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200)) {
    throw new AlertSettingsError('mutedDevices must be a list of device ids');
  }
  const quiet = input.quietHours ?? null;
  if (quiet !== null) {
    const { start, end } = quiet as { start?: unknown; end?: unknown };
    if (typeof start !== 'string' || typeof end !== 'string' || !TIME.test(start) || !TIME.test(end) || start === end) {
      throw new AlertSettingsError('Quiet hours need a start and end like 22:00 and 07:00');
    }
    return { kinds, mutedDevices: [...new Set(muted as string[])], quietHours: { start, end } };
  }
  return { kinds, mutedDevices: [...new Set(muted as string[])], quietHours: null };
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Whether `at` (ms) falls inside quiet hours, in the local time zone. */
export function inQuietHours(settings: AlertSettings, at: number): boolean {
  if (!settings.quietHours) return false;
  const date = new Date(at);
  const now = date.getHours() * 60 + date.getMinutes();
  const start = minutesOf(settings.quietHours.start);
  const end = minutesOf(settings.quietHours.end);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** Whether an alert should pop up as a notification. */
export function shouldNotify(settings: AlertSettings, alert: Alert): boolean {
  if (!settings.kinds[alert.kind]) return false;
  if (settings.mutedDevices.includes(alert.deviceId)) return false;
  // A heater sensor fault matters even at night.
  if (alert.kind !== 'sensor-fault' && inQuietHours(settings, alert.at)) return false;
  return true;
}
