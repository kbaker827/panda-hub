/**
 * Recent readings per device, kept in memory for charts: one point a minute for the last 24 hours.
 * Nothing is written to disk; the history starts again when the bridge or app restarts.
 */
import type { DeviceView } from './registry';
import type { DeviceState } from './identify';

export interface HistorySeries {
  readonly metric: string;
  readonly label: string;
  readonly unit: string;
  /** [time in ms, value], oldest first. */
  readonly points: readonly (readonly [number, number])[];
}

interface Metric {
  readonly metric: string;
  readonly label: string;
  readonly unit: string;
  readonly read: (state: DeviceState) => number | null;
}

/** What each kind of device charts. Kinds not listed have nothing worth charting. */
export const HISTORY_METRICS: Readonly<Partial<Record<DeviceState['kind'], readonly Metric[]>>> = {
  breath: [
    { metric: 'chamber', label: 'Chamber', unit: '°C', read: (s) => (s.kind === 'breath' ? s.chamberTemp : null) },
    { metric: 'heater', label: 'Heater', unit: '°C', read: (s) => (s.kind === 'breath' ? s.heaterTemp : null) },
  ],
  dragonbreath: [
    { metric: 'chamber', label: 'Chamber', unit: '°C', read: (s) => (s.kind === 'dragonbreath' ? s.chamberTemp : null) },
    { metric: 'heater', label: 'Heater', unit: '°C', read: (s) => (s.kind === 'dragonbreath' ? s.heaterTemp : null) },
  ],
  pwr: [{ metric: 'watts', label: 'Power draw', unit: 'W', read: (s) => (s.kind === 'pwr' ? s.watts : null) }],
  sensepro: [
    { metric: 'aqi', label: 'Air quality index', unit: '', read: (s) => (s.kind === 'sensepro' ? s.aqi : null) },
    { metric: 'pm25', label: 'PM2.5', unit: 'µg/m³', read: (s) => (s.kind === 'sensepro' ? s.pm25 : null) },
    { metric: 'temperature', label: 'Temperature', unit: '°C', read: (s) => (s.kind === 'sensepro' ? s.temperature : null) },
  ],
  u1: [
    { metric: 'bed', label: 'Bed', unit: '°C', read: (s) => (s.kind === 'u1' ? s.bed.temp : null) },
    { metric: 'nozzle1', label: 'Nozzle 1', unit: '°C', read: (s) => (s.kind === 'u1' ? (s.nozzles[0]?.temp ?? null) : null) },
  ],
};

export interface HistoryOptions {
  /** Shortest gap between two points of one device. */
  readonly intervalMs?: number;
  /** How far back to keep points. */
  readonly keepMs?: number;
  readonly now?: () => number;
}

export class HistoryRecorder {
  private series: ReadonlyMap<string, readonly HistorySeries[]> = new Map();
  private lastAt: ReadonlyMap<string, number> = new Map();
  private readonly intervalMs: number;
  private readonly keepMs: number;
  private readonly now: () => number;

  constructor(options: HistoryOptions = {}) {
    this.intervalMs = options.intervalMs ?? 60_000;
    this.keepMs = options.keepMs ?? 24 * 60 * 60 * 1000;
    this.now = options.now ?? Date.now;
  }

  /** Feed every device update; at most one point per interval is kept. Offline devices add nothing. */
  record(device: DeviceView): void {
    const metrics = HISTORY_METRICS[device.state.kind];
    if (!metrics || device.status !== 'open') return;
    const at = this.now();
    const last = this.lastAt.get(device.id);
    if (last !== undefined && at - last < this.intervalMs) return;
    const previous = this.series.get(device.id) ?? metrics.map(({ metric, label, unit }) => ({ metric, label, unit, points: [] }));
    const cutoff = at - this.keepMs;
    let added = false;
    const next = metrics.map((metric, index) => {
      const old = previous[index] ?? { metric: metric.metric, label: metric.label, unit: metric.unit, points: [] };
      const value = metric.read(device.state);
      const kept = old.points.filter(([time]) => time >= cutoff);
      if (value === null) return { ...old, points: kept };
      added = true;
      return { ...old, points: [...kept, [at, value] as const] };
    });
    if (!added) return;
    this.series = new Map(this.series).set(device.id, next);
    this.lastAt = new Map(this.lastAt).set(device.id, at);
  }

  get(id: string): readonly HistorySeries[] {
    return this.series.get(id) ?? [];
  }

  forget(id: string): void {
    const series = new Map(this.series);
    const lastAt = new Map(this.lastAt);
    series.delete(id);
    lastAt.delete(id);
    this.series = series;
    this.lastAt = lastAt;
  }
}
