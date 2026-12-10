import type { Alert, Automation, Command, DeviceView, HistorySeries } from '@panda-hub/core';

/**
 * Where the app gets its devices from. On a phone it talks to the devices directly;
 * in a browser it goes through the bridge, because browsers can't reach them.
 */
/** What the bridge found out about newer Panda Hub releases. */
export interface UpdateInfo {
  readonly enabled: boolean;
  readonly current: string | null;
  readonly latest: string | null;
  readonly available: boolean;
  readonly url: string | null;
  readonly checkedAt: number | null;
  readonly error: string | null;
}

export interface DeviceSource {
  readonly kind: 'direct' | 'bridge';
  start(): Promise<void>;
  stop(): void;
  subscribe(listener: (devices: readonly DeviceView[]) => void): () => void;
  add(host: string): Promise<DeviceView>;
  scan(): Promise<readonly DeviceView[]>;
  remove(id: string): Promise<void>;
  /** Name a device; null goes back to the name it reports. */
  rename(id: string, name: string | null): Promise<DeviceView>;
  send(id: string, commands: readonly Command[]): Promise<void>;
  /**
   * Ask whether a newer Panda Hub release is out. Only the bridge can (it serves the web and desktop apps);
   * phone apps are updated through their app store, so the direct source leaves this out.
   */
  checkForUpdate?(force: boolean): Promise<UpdateInfo | null>;
  /** The last day of readings for charts. */
  history?(id: string): Promise<readonly HistorySeries[]>;
  /** Recent alerts, newest first, and a way to hear about new ones. Bridge only. */
  alerts?(): Promise<readonly Alert[]>;
  onAlert?(listener: (alert: Alert) => void): () => void;
  /** Automations run in the bridge, which stays connected; phones can't run them. */
  automations?(): Promise<readonly Automation[]>;
  saveAutomations?(automations: readonly Automation[]): Promise<readonly Automation[]>;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
