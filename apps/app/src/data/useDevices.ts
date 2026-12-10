import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Command, DeviceView } from '@panda-hub/core';
import { createSource } from './createSource';
import { errorMessage, type DeviceSource } from './source';

export interface DevicesApi {
  readonly source: DeviceSource;
  readonly devices: readonly DeviceView[];
  readonly loading: boolean;
  readonly scanning: boolean;
  readonly error: string | null;
  clearError(): void;
  scan(): Promise<void>;
  add(host: string): Promise<boolean>;
  remove(id: string): Promise<void>;
  rename(id: string, name: string | null): Promise<boolean>;
  send(id: string, build: () => readonly Command[]): Promise<void>;
}

export function useDevices(): DevicesApi {
  const source = useMemo(() => createSource(), []);
  const [devices, setDevices] = useState<readonly DeviceView[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = source.subscribe(setDevices);
    source
      .start()
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setLoading(false));
    return () => {
      unsubscribe();
      source.stop();
    };
  }, [source]);

  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  }, []);

  return {
    source,
    devices,
    loading,
    scanning,
    error,
    clearError: () => setError(null),
    scan: async () => {
      setScanning(true);
      await run(() => source.scan());
      setScanning(false);
    },
    add: (host) => run(() => source.add(host)),
    remove: async (id) => {
      await run(() => source.remove(id));
    },
    rename: (id, name) => run(() => source.rename(id, name)),
    /** Builders validate input and throw on bad values; the error shows in the banner. */
    send: async (id, build) => {
      await run(async () => source.send(id, build()));
    },
  };
}
