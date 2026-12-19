import type { Alert, AlertSettings, Automation, Command, DeviceView, FirmwareStatus, HistorySeries, UpdateInfo } from '@panda-hub/core';

/**
 * Where the app gets its devices from. On a phone it talks to the devices directly;
 * in a browser it goes through the bridge, because browsers can't reach them.
 */
/** What GitHub says about newer Panda Hub releases (checked by the bridge, or by the phone app itself). */
export type { UpdateInfo } from '@panda-hub/core';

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
  /** Ask GitHub whether a newer Panda Hub release is out: through the bridge, or from the phone itself. */
  checkForUpdate?(force: boolean): Promise<UpdateInfo | null>;
  /** Restart the desktop app into a downloaded update. Only when the update info says it's ready. */
  installUpdate?(): Promise<void>;
  /** The device's own firmware: what it runs, what's out, and how an update is going. */
  firmware?(id: string, force: boolean): Promise<FirmwareStatus>;
  /** Start installing the release the user agreed to. */
  installFirmware?(id: string, version: string): Promise<FirmwareStatus>;
  /** The last day of readings for charts. */
  history?(id: string): Promise<readonly HistorySeries[]>;
  /** Recent alerts, newest first, and a way to hear about new ones. `notify` says whether to pop it up. */
  alerts?(): Promise<readonly Alert[]>;
  onAlert?(listener: (alert: Alert, notify: boolean) => void): () => void;
  /** Which alerts become notifications. */
  alertSettings?(): Promise<AlertSettings>;
  saveAlertSettings?(settings: AlertSettings): Promise<AlertSettings>;
  /** Automations run in the bridge, which stays connected; phones can't run them. */
  automations?(): Promise<readonly Automation[]>;
  saveAutomations?(automations: readonly Automation[]): Promise<readonly Automation[]>;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
