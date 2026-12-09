import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeviceRecord, type DeviceRecord, type RecordStore } from '@panda-hub/core';

/** Saved devices, kept in one JSON file so the bridge remembers them across restarts. */
export class DeviceStore implements RecordStore {
  private readonly file: string;

  constructor(dataDir: string) {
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
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error(`${this.file} should hold a list of devices`);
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
