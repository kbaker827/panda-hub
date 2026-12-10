import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AutomationRunner,
  automationDevices,
  parseAutomations,
  parsePendingActions,
  type Automation,
  type PendingAction,
} from '../src/automations';
import { readDevice, type DeviceKind } from '../src/identify';
import type { DeviceView } from '../src/registry';
import type { ConnectionStatus } from '../src/connection';
import type { Command, JsonObject } from '../src/envelope';

function view(id: string, kind: DeviceKind, raw: JsonObject, status: ConnectionStatus = 'open'): DeviceView {
  return { id, host: '10.0.0.9', kind, name: id, status, error: null, lastMessageAt: 1, state: readDevice(kind, raw), raw };
}

const u1 = (printState: string, status: ConnectionStatus = 'open') =>
  view('u1', 'u1', { print_stats: { state: printState }, extruder: { temperature: 30 } }, status);
const pwr = (on: boolean) => view('pwr', 'pwr', { ele: { power_state: on ? 1 : 0 } });
const breath = (on: boolean, drying = false) => view('b', 'breath', { settings: { work_on: on, drying_running: drying } });

const afterPrint: Automation = { id: 'a', type: 'pwr-off-after-print', enabled: true, printerId: 'u1', pwrId: 'pwr', delayMinutes: 5 };

function setup(devices: Record<string, DeviceView>, automations: readonly Automation[], now = () => Date.now()) {
  const sent: { id: string; commands: readonly Command[] }[] = [];
  const reports: string[] = [];
  let saved: readonly PendingAction[] = [];
  const runner = new AutomationRunner({
    hub: {
      get: (id) => {
        const device = devices[id];
        if (!device) throw new Error('missing');
        return device;
      },
      send: async (id, commands) => {
        sent.push({ id, commands });
      },
    },
    report: (_device, title) => reports.push(title),
    onPendingChange: (pending) => {
      saved = pending;
    },
    now,
  });
  runner.set(automations);
  return { runner, sent, reports, saved: () => saved };
}

describe('automations v0.6.2', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 11, 10, 22, 0, 0) }));
  afterEach(() => vi.useRealTimers());

  it('parses every type and names the devices each uses', () => {
    const list: Automation[] = [
      afterPrint,
      { id: 'b', type: 'breath-with-print', enabled: true, printerId: 'u1', breathId: 'b', offDelayMinutes: 0 },
      { id: 'c', type: 'pwr-off-after-drying', enabled: true, breathId: 'b', pwrId: 'pwr', delayMinutes: 2 },
      { id: 'd', type: 'pwr-off-at-time', enabled: true, pwrId: 'pwr', time: '23:30', printerId: null },
    ];
    expect(parseAutomations(list)).toEqual(list);
    expect(() => parseAutomations([{ ...list[3], time: '24:00' }])).toThrow(/23:30/);
    expect(() => parseAutomations([{ ...list[1], offDelayMinutes: -1 }])).toThrow(/0 to 120/);
    expect(automationDevices(list[1] as Automation)).toEqual(['u1', 'b']);
    expect(automationDevices(list[3] as Automation)).toEqual(['pwr']);
    expect(parsePendingActions([{ automationId: 'a', dueAt: 5, waitedMinutes: 0 }, { bad: true }, 'x'])).toEqual([{ automationId: 'a', dueAt: 5, waitedMinutes: 0 }]);
    expect(parsePendingActions(null)).toEqual([]);
  });

  it('keeps a waiting switch-off when another automation is saved, and saves what is waiting', async () => {
    const devices = { u1: u1('complete'), pwr: pwr(true) };
    const { runner, sent, saved } = setup(devices, [afterPrint]);
    runner.update(u1('printing'));
    runner.update(u1('complete'));
    expect(saved()).toHaveLength(1);
    runner.set([afterPrint, { id: 'other', type: 'pwr-off-at-time', enabled: true, pwrId: 'pwr', time: '06:00', printerId: null }]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(sent).toHaveLength(1);
    expect(saved()).toEqual([]);
    runner.stop();
  });

  it('cancels a waiting switch-off when its own automation changes', async () => {
    const { runner, sent } = setup({ u1: u1('complete'), pwr: pwr(true) }, [afterPrint]);
    runner.update(u1('printing'));
    runner.update(u1('complete'));
    runner.set([{ ...afterPrint, delayMinutes: 30 }]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toHaveLength(0);
  });

  it('runs a saved step after a restart, straight away if it came due while stopped', async () => {
    const { runner, sent } = setup({ u1: u1('complete'), pwr: pwr(true) }, [afterPrint]);
    runner.restore([{ automationId: 'a', dueAt: Date.now() - 1000, waitedMinutes: 0 }, { automationId: 'gone', dueAt: 0, waitedMinutes: 0 }]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([{ id: 'pwr', commands: [{ pwr: { power: 0 } }] }]);
  });

  it('ignores updates from a device that dropped off', async () => {
    const { runner, sent } = setup({ u1: u1('complete'), pwr: pwr(true) }, [afterPrint]);
    runner.update(u1('printing'));
    runner.update(u1('complete', 'closed'));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toHaveLength(0);
  });

  it('runs a Panda Breath while the U1 prints', async () => {
    const devices: Record<string, DeviceView> = { u1: u1('printing'), b: breath(false) };
    const { runner, sent, reports } = setup(devices, [{ id: 'bw', type: 'breath-with-print', enabled: true, printerId: 'u1', breathId: 'b', offDelayMinutes: 2 }]);
    runner.update(u1('printing'));
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([{ id: 'b', commands: [{ settings: { work_on: true } }] }]);
    devices.b = breath(true);
    devices.u1 = u1('complete');
    runner.update(u1('complete'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent[1]).toEqual({ id: 'b', commands: [{ settings: { work_on: false } }] });
    expect(reports).toEqual(['Panda Breath on', 'Panda Breath off']);
  });

  it('leaves the Breath on when it is drying filament at the end of the print', async () => {
    const devices: Record<string, DeviceView> = { u1: u1('complete'), b: breath(true, true) };
    const { runner, sent } = setup(devices, [{ id: 'bw', type: 'breath-with-print', enabled: true, printerId: 'u1', breathId: 'b', offDelayMinutes: 0 }]);
    runner.update(u1('printing'));
    runner.update(u1('complete'));
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(0);
  });

  it('switches the PWR off after drying finishes', async () => {
    const { runner, sent } = setup({ b: breath(true), pwr: pwr(true) }, [{ id: 'd', type: 'pwr-off-after-drying', enabled: true, breathId: 'b', pwrId: 'pwr', delayMinutes: 3 }]);
    runner.update(breath(true, true));
    runner.update(breath(true, false));
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(sent).toEqual([{ id: 'pwr', commands: [{ pwr: { power: 0 } }] }]);
  });

  it('switches off at the set time once a day, but not during a print', async () => {
    const devices: Record<string, DeviceView> = { u1: u1('printing'), pwr: pwr(true) };
    const rule: Automation = { id: 't', type: 'pwr-off-at-time', enabled: true, pwrId: 'pwr', time: '22:01', printerId: 'u1' };
    const { runner, sent, reports } = setup(devices, [rule]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(sent).toHaveLength(0);
    expect(reports).toEqual(['Power left on']);
    devices.u1 = u1('standby');
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(sent).toHaveLength(1);
    runner.stop();
  });
});
