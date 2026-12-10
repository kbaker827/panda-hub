import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeviceRecord, type DeviceRecord, type RecordStore } from '@panda-hub/core';

/** Saved devices, kept in one JSON file so the bridge remembers them across restarts. */
export class DeviceStore implements RecordStore {
  private readonly file: string;

  constructor(
    dataDir: string,
    private readonly warn: (message: string) => void = () => undefined,
  ) {
    this.file = path.join(dataDir, 'devices.json');
  }

  async load(): Promise<readonly DeviceRecord[]> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed)) {
      // A damaged list must not stop the bridge (or the desktop app) from starting. Keep it for whoever wants to look.
      const kept = `${this.file}.damaged-${Date.now()}`;
      await rename(this.file, kept).catch(() => undefined);
      this.warn(`${this.file} was damaged, so Panda Hub started with no saved devices. The old file is at ${kept}`);
      return [];
    }
    return parsed.filter(isDeviceRecord);
  }

  /** Write to a temp file first so a crash mid-write can't leave a half-written list. */
  async save(devices: readonly DeviceRecord[]): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(temp, `${JSON.stringify(devices, null, 2)}\n`, 'utf8');
    await rename(temp, this.file);
  }
}
