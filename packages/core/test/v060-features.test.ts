import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertWatcher, type Alert } from '../src/alerts';
import { AutomationError, AutomationRunner, parseAutomations, type Automation } from '../src/automations';
import { HistoryRecorder } from '../src/history';
import { readDevice, type DeviceKind } from '../src/identify';
import type { DeviceView } from '../src/registry';
import type { ConnectionStatus } from '../src/connection';
import type { Command, JsonObject } from '../src/envelope';

function view(id: string, kind: DeviceKind, raw: JsonObject, status: ConnectionStatus = 'open'): DeviceView {
  return { id, host: '10.0.0.9', kind, name: id, status, error: null, lastMessageAt: 1, state: readDevice(kind, raw), raw };
}

const u1 = (printState: string, nozzle = 30) => view('u1', 'u1', { print_stats: { state: printState, filename: 'cube.gcode' }, extruder: { temperature: nozzle } });
const pwr = (on: boolean) => view('pwr', 'pwr', { ele: { power_state: on ? 1 : 0 } });

describe('HistoryRecorder', () => {
  it('keeps one point per interval, drops old points and ignores offline devices', () => {
    let now = 0;
    const history = new HistoryRecorder({ intervalMs: 60_000, keepMs: 180_000, now: () => now });
    const breath = (temp: number, status: ConnectionStatus = 'open') => view('b', 'breath', { settings: { cal_warehouse_temp: temp } }, status);
    history.record(breath(20));
    now = 30_000;
    history.record(breath(21));
    now = 60_000;
    history.record(breath(22));
    now = 120_000;
    history.record(breath(99, 'closed'));
    now = 250_000;
    history.record(breath(24));
    const chamber = history.get('b').find((series) => series.metric === 'chamber');
    expect(chamber?.points).toEqual([[250_000, 24]]);
    history.forget('b');
    expect(history.get('b')).toEqual([]);
    history.record(view('k', 'knomi', {}));
    expect(history.get('k')).toEqual([]);
  });
});

describe('AlertWatcher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('alerts on drying done, sensor faults and finished or failed prints', () => {
    const watcher = new AlertWatcher({ now: () => 5 });
    const seen: Alert[] = [];
    watcher.onAlert((alert) => seen.push(alert));
    watcher.update(view('b', 'breath', { settings: { drying_running: true } }));
    watcher.update(view('b', 'breath', { settings: { drying_running: false, ptc_sensor_state: 'open' } }));
    watcher.update(u1('printing'));
    watcher.update(u1('complete'));
    watcher.update(u1('printing'));
    watcher.update(u1('error'));
    expect(seen.map((alert) => alert.kind)).toContain('drying-done');
    expect(seen.map((alert) => alert.kind)).toContain('print-done');
    expect(seen.map((alert) => alert.kind)).toContain('print-failed');
    expect(seen.find((alert) => alert.kind === 'print-done')?.body).toContain('cube.gcode');
  });

  it('alerts on a device that stays offline, not on a short drop', () => {
    const watcher = new AlertWatcher({ offlineAfterMs: 1000 });
    const seen: Alert[] = [];
    watcher.onAlert((alert) => seen.push(alert));
    watcher.update(pwr(true));
    watcher.update({ ...pwr(true), status: 'closed' });
    vi.advanceTimersByTime(500);
    watcher.update(pwr(true));
    vi.advanceTimersByTime(1000);
    expect(seen).toHaveLength(0);
    watcher.update({ ...pwr(true), status: 'closed' });
    watcher.update({ ...pwr(true), status: 'connecting' });
    vi.advanceTimersByTime(1000);
    expect(seen.map((alert) => alert.kind)).toEqual(['offline']);
    watcher.stop();
  });
});

describe('parseAutomations', () => {
  const good = { id: 'a1', type: 'pwr-off-after-print', enabled: true, printerId: 'u1', pwrId: 'pwr', delayMinutes: 10 };
  it('accepts a good list and refuses bad ones', () => {
    expect(parseAutomations([good])).toEqual([good]);
    expect(() => parseAutomations({})).toThrow(AutomationError);
    expect(() => parseAutomations([{ ...good, delayMinutes: 0 }])).toThrow(/1 to 120/);
    expect(() => parseAutomations([{ ...good, type: 'heater-on' }])).toThrow(/unknown type/);
    expect(() => parseAutomations([good, good])).toThrow(/unique id/);
    expect(() => parseAutomations([{ ...good, pwrId: '' }])).toThrow(/printer and a Panda PWR/);
  });
});

describe('AutomationRunner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(devices: Record<string, DeviceView>, fail = false) {
    const sent: { id: string; commands: readonly Command[] }[] = [];
    const reports: string[] = [];
    const runner = new AutomationRunner({
      hub: {
        get: (id) => {
          const device = devices[id];
          if (!device) throw new Error('missing');
          return device;
        },
        send: async (id, commands) => {
          if (fail) throw new Error('HTTP 500');
          sent.push({ id, commands });
        },
      },
      report: (_device, title) => reports.push(title),
    });
    const rule: Automation = { id: 'r', type: 'pwr-off-after-print', enabled: true, printerId: 'u1', pwrId: 'pwr', delayMinutes: 5 };
    runner.set([rule]);
    return { runner, sent, reports };
  }

  it('switches the PWR off after the wait once the nozzle is cool', async () => {
    const devices: Record<string, DeviceView> = { u1: u1('complete', 80), pwr: pwr(true) };
    const { runner, sent, reports } = setup(devices);
    runner.update(u1('printing'));
    runner.update(u1('complete', 80));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(sent).toHaveLength(0);
    devices.u1 = u1('complete', 40);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([{ id: 'pwr', commands: [{ pwr: { power: 0 } }] }]);
    expect(reports).toEqual(['Printer switched off']);
  });

  it('does nothing when a new print starts, after a cancelled print, or when disabled', async () => {
    const devices: Record<string, DeviceView> = { u1: u1('printing'), pwr: pwr(true) };
    const { runner, sent } = setup(devices);
    runner.update(u1('printing'));
    runner.update(u1('complete'));
    runner.update(u1('printing'));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    runner.update(u1('cancelled'));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toHaveLength(0);
    runner.set([{ id: 'r', type: 'pwr-off-after-print', enabled: false, printerId: 'u1', pwrId: 'pwr', delayMinutes: 5 }]);
    runner.update(u1('printing'));
    runner.update(u1('complete'));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toHaveLength(0);
  });

  it('gives up on a nozzle that never cools, and reports a refused command', async () => {
    const hot: Record<string, DeviceView> = { u1: u1('complete', 200), pwr: pwr(true) };
    const first = setup(hot);
    first.runner.update(u1('printing'));
    first.runner.update(u1('complete', 200));
    await vi.advanceTimersByTimeAsync(70 * 60_000);
    expect(first.sent).toHaveLength(0);
    expect(first.reports).toEqual(['Power left on']);

    const second = setup({ u1: u1('complete'), pwr: pwr(true) }, true);
    second.runner.update(u1('printing'));
    second.runner.update(u1('complete'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(second.reports).toEqual(["Couldn't switch off"]);
  });
});
