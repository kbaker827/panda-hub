import type { Command, DeviceView } from '@panda-hub/core';

/**
 * Where the app gets its devices from. On a phone it talks to the devices directly;
 * in a browser it goes through the bridge, because browsers can't reach them.
 */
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
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
