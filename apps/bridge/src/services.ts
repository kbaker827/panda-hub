/**
 * What the bridge does with device updates besides relaying them: keep a day of readings
 * for charts, raise alerts, and run automations (saved in automations.json).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AlertWatcher,
  AutomationRunner,
  HistoryRecorder,
  parseAutomations,
  type Alert,
  type Automation,
  type DeviceRegistry,
} from '@panda-hub/core';

/** Alerts kept for the app's "Recent alerts" list. */
const RECENT_ALERTS = 50;

export interface BridgeServices {
  readonly history: HistoryRecorder;
  readonly alerts: AlertWatcher;
  recentAlerts(): readonly Alert[];
  automations(): readonly Automation[];
  /** Checks, saves and starts using a new list. Throws AutomationError for a bad list. */
  saveAutomations(value: unknown): Promise<readonly Automation[]>;
  stop(): void;
}

async function loadAutomations(file: string | null, log: (message: string) => void): Promise<readonly Automation[]> {
  if (!file) return [];
  try {
    return parseAutomations(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`Ignoring ${file}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

export async function startServices(hub: DeviceRegistry, dataDir: string | null, log: (message: string) => void): Promise<BridgeServices> {
  const file = dataDir ? path.join(dataDir, 'automations.json') : null;
  const history = new HistoryRecorder();
  const alerts = new AlertWatcher();
  let recent: readonly Alert[] = [];
  alerts.onAlert((alert) => {
    recent = [alert, ...recent].slice(0, RECENT_ALERTS);
    log(`Alert: ${alert.title}. ${alert.body}`);
  });
  const runner = new AutomationRunner({
    hub,
    report: (device, title, body) => alerts.emit('automation', device, title, body),
  });
  runner.set(await loadAutomations(file, log));

  const take = (device: Parameters<HistoryRecorder['record']>[0]) => {
    history.record(device);
    alerts.update(device);
    runner.update(device);
  };
  hub.list().forEach(take);
  const unsubscribe = hub.onChange(take);
  const unsubscribeRemove = hub.onRemove((id) => {
    history.forget(id);
    alerts.forget(id);
  });

  return {
    history,
    alerts,
    recentAlerts: () => recent,
    automations: () => runner.list(),
    async saveAutomations(value) {
      const automations = parseAutomations(value);
      if (file) {
        await mkdir(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(temp, `${JSON.stringify(automations, null, 2)}\n`, 'utf8');
        await rename(temp, file);
      }
      runner.set(automations);
      return automations;
    },
    stop() {
      unsubscribe();
      unsubscribeRemove();
      runner.stop();
      alerts.stop();
    },
  };
}
