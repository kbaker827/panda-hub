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
    if (was.kind === 'breath' && is.kind === 'breath' && was.drying.running === true && is.drying.running === false) {
      this.emit('drying-done', now, 'Drying finished', `${now.name} has finished drying filament.`);
    }
    const fault = sensorFault(now);
    if (fault && sensorFault(before) === null) {
      this.emit('sensor-fault', now, 'Heater sensor fault', `${now.name} reports its heater sensor is ${fault}. Check it before heating again.`);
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
