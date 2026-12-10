/**
 * What the bridge does with device updates besides relaying them: keep a day of readings
 * for charts, raise alerts, and run automations. Saved in the data folder:
 * automations.json, automations-pending.json (steps waiting to run) and alert-settings.json.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AlertWatcher,
  AutomationRunner,
  DEFAULT_ALERT_SETTINGS,
  HistoryRecorder,
  automationDevices,
  parseAlertSettings,
  parseAutomations,
  parsePendingActions,
  shouldNotify,
  type Alert,
  type AlertSettings,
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
  alertSettings(): AlertSettings;
  /** Checks and saves notification settings. Throws AlertSettingsError for bad ones. */
  saveAlertSettings(value: unknown): Promise<AlertSettings>;
  /** Whether an alert should pop up as a notification under the saved settings. */
  notifies(alert: Alert): boolean;
  stop(): void;
}

type Log = (message: string) => void;

async function readJsonFile<T>(file: string | null, parse: (value: unknown) => T, fallback: T, log: Log): Promise<T> {
  if (!file) return fallback;
  try {
    return parse(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`Ignoring ${file}: ${error instanceof Error ? error.message : String(error)}`);
    return fallback;
  }
}

async function writeJsonFile(file: string | null, value: unknown): Promise<void> {
  if (!file) return;
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temp, file);
}

export async function startServices(hub: DeviceRegistry, dataDir: string | null, log: Log): Promise<BridgeServices> {
  const fileFor = (name: string) => (dataDir ? path.join(dataDir, name) : null);
  const automationsFile = fileFor('automations.json');
  const pendingFile = fileFor('automations-pending.json');
  const settingsFile = fileFor('alert-settings.json');

  const history = new HistoryRecorder();
  const alerts = new AlertWatcher();
  let recent: readonly Alert[] = [];
  let settings = await readJsonFile(settingsFile, parseAlertSettings, DEFAULT_ALERT_SETTINGS, log);
  alerts.onAlert((alert) => {
    recent = [alert, ...recent].slice(0, RECENT_ALERTS);
    log(`Alert: ${alert.title}. ${alert.body}`);
  });

  // Pending steps are written one after another, so an older list never lands last.
  let pendingWrite: Promise<void> = Promise.resolve();
  let stopped = false;
  const runner = new AutomationRunner({
    hub,
    report: (device, title, body) => alerts.emit('automation', device, title, body),
    onPendingChange: (pending) => {
      if (stopped) return;
      pendingWrite = pendingWrite
        .then(() => writeJsonFile(pendingFile, pending))
        .catch((error: unknown) => log(`Couldn't save waiting automations: ${error instanceof Error ? error.message : String(error)}`));
    },
  });
  runner.set(await readJsonFile(automationsFile, parseAutomations, [], log));
  runner.restore(await readJsonFile(pendingFile, parsePendingActions, [], log));

  const saveAutomations = async (value: unknown): Promise<readonly Automation[]> => {
    const automations = parseAutomations(value);
    await writeJsonFile(automationsFile, automations);
    runner.set(automations);
    return automations;
  };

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
    // An automation can't work without one of its devices; drop it rather than leave it waiting.
    const kept = runner.list().filter((automation) => !automationDevices(automation).includes(id));
    if (kept.length !== runner.list().length) {
      saveAutomations(kept).catch((error: unknown) => log(`Couldn't update automations: ${error instanceof Error ? error.message : String(error)}`));
    }
    if (settings.mutedDevices.includes(id)) {
      settings = { ...settings, mutedDevices: settings.mutedDevices.filter((item) => item !== id) };
      writeJsonFile(settingsFile, settings).catch(() => undefined);
    }
  });

  return {
    history,
    alerts,
    recentAlerts: () => recent,
    automations: () => runner.list(),
    saveAutomations,
    alertSettings: () => settings,
    async saveAlertSettings(value) {
      const next = parseAlertSettings(value);
      await writeJsonFile(settingsFile, next);
      settings = next;
      return next;
    },
    notifies: (alert) => shouldNotify(settings, alert),
    stop() {
      stopped = true;
      unsubscribe();
      unsubscribeRemove();
      runner.stop();
      alerts.stop();
    },
  };
}
