/**
 * Updating a device's own firmware.
 *
 * DragonBreath and PopKnomi publish their firmware as GitHub releases and take it as an upload, the same way their
 * own web pages send it. Panda Hub only installs the project's latest release, and only if it matches the SHA-256
 * GitHub publishes for it. A Snapmaker U1 with Paxx firmware has its own updater on its touchscreen, so for that one
 * Panda Hub says when a newer build is out and leaves installing to the printer.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { isPaxxFirmware, u1FirmwareConfigUrl } from './devices/u1';
import { getPath, isObject, readString, type JsonObject } from './envelope';
import type { DeviceKind } from './identify';
import type { DeviceView } from './registry';

export interface FirmwareResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FirmwareFetch = (
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: Uint8Array<ArrayBuffer>; signal: AbortSignal },
) => Promise<FirmwareResponse>;

export type FirmwareStage = 'downloading' | 'installing' | 'restarting' | 'done' | 'failed';

export interface FirmwareJob {
  readonly stage: FirmwareStage;
  readonly version: string;
  readonly error: string | null;
}

export interface FirmwareStatus {
  /** 'app': Panda Hub installs it. 'printer': the printer's own updater does. Null: Panda Hub can't update this device. */
  readonly method: 'app' | 'printer' | null;
  /** False when the user turned update checks off. */
  readonly enabled: boolean;
  readonly current: string | null;
  readonly latest: string | null;
  readonly available: boolean;
  /** The release's page on GitHub, for its notes. */
  readonly notesUrl: string | null;
  readonly checkedAt: number | null;
  readonly error: string | null;
  /** The running or last update, if there was one. */
  readonly job: FirmwareJob | null;
}

/** An update that can't start, or a request that makes no sense right now. */
export class FirmwareError extends Error {}

interface Asset {
  readonly name: string;
  readonly url: string;
  readonly size: number;
  readonly sha256: string | null;
}

interface Release {
  readonly tag: string;
  readonly prerelease: boolean;
  readonly page: string;
  readonly assets: readonly Asset[];
}

interface Target {
  readonly repo: string;
  /** The application image. Factory images and bootloaders would not work as an update. */
  readonly asset: RegExp;
  /** The most the device's update partition holds. */
  readonly maxBytes: number;
  /** Where the device's own web page uploads to, tried in order when one doesn't exist. */
  readonly paths: readonly string[];
  readonly headers: Readonly<Record<string, string>>;
}

const APP_TARGETS: Partial<Record<DeviceKind, Target>> = {
  dragonbreath: {
    repo: 'plastikman/DragonBreath',
    asset: /^dragonbreath-v\d+\.\d+\.\d+\.bin$/,
    maxBytes: 4 * 1024 * 1024,
    paths: ['/api/v1/system/update', '/update'],
    // Not a secret: it's what its web page sends when no control token is set, to keep other websites out.
    headers: { 'X-DragonBreath-Auth': 'web' },
  },
  popknomi: {
    repo: 'bigtreetech/PopKnomi',
    asset: /^pop_knomi_\d+(\.\d+){3}\.bin$/,
    maxBytes: 4_718_592,
    paths: ['/ota'],
    headers: { 'OTA-Type': 'ota_fw' },
  },
};

const PAXX_REPO = 'paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware';
/** Every ESP32 application image starts with this byte. */
const ESP_IMAGE_MAGIC = 0xe9;
const CHECK_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;
const BUSY: readonly FirmwareStage[] = ['downloading', 'installing', 'restarting'];

/** "v1.1.21" and "01.00.00.01" as numbers; null for development builds and anything else. */
function plainVersion(text: string | null): readonly number[] | null {
  return text !== null && /^v?\d+(\.\d+){2,3}$/i.test(text) ? text.replace(/^v/i, '').split('.').map(Number) : null;
}

/** "2.1.2-paxx12-25" → [2, 1, 2, 25]; null for development builds. */
function paxxVersion(text: string | null): readonly number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)-paxx12-(\d+)$/.exec(text ?? '');
  return match ? match.slice(1).map(Number) : null;
}

function newer(a: readonly number[] | null, b: readonly number[] | null): boolean {
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** Whether `latest` should be offered to a device running `current`. Development builds are left alone. */
export function isNewerFirmware(latest: string | null, current: string | null): boolean {
  return newer(plainVersion(latest), plainVersion(current));
}

function parseRelease(value: unknown, repo: string): Release | null {
  if (!isObject(value) || typeof value.tag_name !== 'string' || value.draft === true) return null;
  const pages = `https://github.com/${repo}/releases/`;
  const assets = (Array.isArray(value.assets) ? value.assets : []).flatMap((item: unknown): Asset[] => {
    if (!isObject(item) || typeof item.name !== 'string' || typeof item.browser_download_url !== 'string' || typeof item.size !== 'number') return [];
    // Only files from this project's own releases.
    if (!item.browser_download_url.startsWith(`${pages}download/`)) return [];
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(typeof item.digest === 'string' ? item.digest : '');
    return [{ name: item.name, url: item.browser_download_url, size: item.size, sha256: digest?.[1]?.toLowerCase() ?? null }];
  });
  const page = typeof value.html_url === 'string' && value.html_url.startsWith(pages) ? value.html_url : pages;
  return { tag: value.tag_name, prerelease: value.prerelease === true, page, assets };
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

type Found = Pick<FirmwareStatus, 'latest' | 'available' | 'notesUrl'> & { readonly asset: Asset | null };
interface Checked extends Found {
  readonly current: string;
  readonly checkedAt: number;
  readonly error: string | null;
}

export interface FirmwareManagerDeps {
  readonly fetch: FirmwareFetch;
  /** The device as it is right now; throws when it isn't saved. */
  readonly device: (id: string) => DeviceView;
  readonly enabled: boolean;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

function currentFirmware(device: DeviceView): string | null {
  return 'firmware' in device.state ? device.state.firmware : null;
}

function methodFor(device: DeviceView): FirmwareStatus['method'] {
  if (APP_TARGETS[device.kind]) return 'app';
  return device.kind === 'u1' && isPaxxFirmware(currentFirmware(device)) ? 'printer' : null;
}

/** Why an update can't start right now, or null when it can. */
function blockedBy(device: DeviceView): string | null {
  if (device.status !== 'open') return `${device.name} is offline. Try again once it reconnects.`;
  if (device.state.kind === 'dragonbreath' && (device.state.heating === true || device.state.drying.running === true)) {
    return `${device.name} is heating. Turn the heater off first.`;
  }
  return null;
}

export class FirmwareManager {
  private checks = new Map<string, Checked>();
  private running = new Map<string, Promise<Checked>>();
  private jobs = new Map<string, FirmwareJob>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: FirmwareManagerDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** What this device runs and whether something newer is out. `force` asks GitHub now. */
  async status(id: string, force = false): Promise<FirmwareStatus> {
    const device = this.deps.device(id);
    const method = methodFor(device);
    const current = currentFirmware(device);
    const job = this.jobs.get(id) ?? null;
    const base: FirmwareStatus = {
      method, enabled: this.deps.enabled, current, latest: null, available: false, notesUrl: null, checkedAt: null, error: null, job,
    };
    // Leave a device alone while it's being updated.
    if (method === null || !this.deps.enabled || current === null || this.isBusy(id)) return base;
    const { asset: _asset, ...checked } = await this.check(device, current, force);
    return { ...base, ...checked, job: this.jobs.get(id) ?? null };
  }

  /**
   * Start installing `version`, the release the user agreed to. Resolves once it has started; follow it with status().
   */
  async install(id: string, version: string): Promise<FirmwareStatus> {
    const device = this.deps.device(id);
    const target = APP_TARGETS[device.kind];
    const current = currentFirmware(device);
    if (!target) throw new FirmwareError("Panda Hub can't install firmware on this device");
    if (!this.deps.enabled) throw new FirmwareError('Update checks are turned off');
    if (current === null) throw new FirmwareError(`${device.name} hasn't said which firmware it runs yet`);
    if (this.isBusy(id)) throw new FirmwareError(`${device.name} is already updating`);
    const blocked = blockedBy(device);
    if (blocked) throw new FirmwareError(blocked);
    this.jobs.set(id, { stage: 'downloading', version, error: null });
    let found: Checked;
    try {
      found = await this.check(device, current, true);
      if (found.error !== null) throw new FirmwareError(found.error);
      if (!found.available || found.latest !== version) throw new FirmwareError('The latest release has changed. Check for updates again.');
      if (!found.asset) throw new FirmwareError("This release has no firmware file Panda Hub can check, so it wasn't installed.");
    } catch (error) {
      this.jobs.delete(id);
      throw error;
    }
    void this.run(id, device, target, version, found.asset);
    return this.status(id);
  }

  private isBusy(id: string): boolean {
    const job = this.jobs.get(id);
    return job !== undefined && BUSY.includes(job.stage);
  }

  private async run(id: string, device: DeviceView, target: Target, version: string, asset: Asset): Promise<void> {
    const stage = (next: FirmwareStage, error: string | null = null) => this.jobs.set(id, { stage: next, version, error });
    try {
      const image = await this.download(target, asset);
      // It may have started heating during the download.
      const blocked = blockedBy(this.deps.device(id));
      if (blocked) throw new FirmwareError(blocked);
      stage('installing');
      await this.upload(device.host, target, image);
      stage('restarting');
      if (!(await this.waitForVersion(id, device, version))) {
        throw new FirmwareError(`${device.name} didn't report ${version} after the update. It may still be restarting; if not, look at its web page.`);
      }
      this.checks.delete(id);
      stage('done');
    } catch (error) {
      stage('failed', error instanceof Error ? error.message : 'The update failed');
    }
  }

  private async download(target: Target, asset: Asset): Promise<Uint8Array<ArrayBuffer>> {
    if (asset.size > target.maxBytes) throw new FirmwareError('The firmware file is too big for this device');
    const image = await this.request(asset.url, {}, 90_000, async (response) => {
      if (!response.ok) throw new FirmwareError(`GitHub answered ${response.status} for the firmware file`);
      return new Uint8Array(await response.arrayBuffer());
    }).catch((error: unknown) => {
      throw error instanceof FirmwareError ? error : new FirmwareError("Couldn't download the firmware. Nothing was changed on the device.");
    });
    if (image.length !== asset.size || hex(sha256(image)) !== asset.sha256) {
      throw new FirmwareError("The downloaded file doesn't match its published checksum, so it wasn't installed.");
    }
    if (image[0] !== ESP_IMAGE_MAGIC) throw new FirmwareError("The release file isn't a firmware image, so it wasn't installed.");
    return image;
  }

  private async upload(host: string, target: Target, image: Uint8Array<ArrayBuffer>): Promise<void> {
    for (const path of target.paths) {
      let answer: { ok: boolean; status: number; text: string };
      try {
        answer = await this.request(
          `http://${host}${path}`,
          { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...target.headers }, body: image },
          180_000,
          async (response) => ({ ok: response.ok, status: response.status, text: await response.text().catch(() => '') }),
        );
      } catch {
        return; // It may have restarted before answering. The version it comes back with tells.
      }
      if (answer.ok) return;
      if (answer.status === 404) continue;
      if (answer.status === 401 || answer.status === 403) throw new FirmwareError('The device is protected by a control token. Update it from its own web page.');
      const reason = readString(parseJson(answer.text), 'message', 'error');
      throw new FirmwareError(`The device refused the update: ${reason ?? `HTTP ${answer.status}`}`);
    }
    throw new FirmwareError("This device's firmware doesn't take updates over Wi-Fi the way Panda Hub expects. Use its own web page.");
  }

  private async waitForVersion(id: string, device: DeviceView, version: string): Promise<boolean> {
    const want = plainVersion(version)?.join('.');
    for (let tries = 0; tries < 60; tries += 1) {
      await this.sleep(2000);
      let now: string | null = null;
      if (device.kind === 'dragonbreath') {
        now = await this.json(`http://${device.host}/api/v2/info`, 3000).then((info) => readString(info, 'firmware')).catch(() => null);
      } else {
        try {
          now = currentFirmware(this.deps.device(id));
        } catch {
          return false; // Forgotten meanwhile.
        }
      }
      if (plainVersion(now)?.join('.') === want) return true;
    }
    return false;
  }

  private check(device: DeviceView, current: string, force: boolean): Promise<Checked> {
    const last = this.checks.get(device.id);
    const age = last ? this.now() - last.checkedAt : Infinity;
    if (last && last.current === current && !force && age < (last.error === null ? CHECK_TTL_MS : RETRY_MS)) return Promise.resolve(last);
    const started = this.running.get(device.id);
    if (started) return started;
    const run = this.find(device, current)
      .then((found): Checked => ({ ...found, current, checkedAt: this.now(), error: null }))
      .catch((error: unknown): Checked => ({
        current, latest: null, available: false, notesUrl: null, asset: null, checkedAt: this.now(),
        error: error instanceof FirmwareError ? error.message : "Couldn't check for new firmware. Try again later.",
      }))
      .then((checked) => {
        this.checks.set(device.id, checked);
        return checked;
      })
      .finally(() => this.running.delete(device.id));
    this.running.set(device.id, run);
    return run;
  }

  private async find(device: DeviceView, current: string): Promise<Found> {
    const target = APP_TARGETS[device.kind];
    if (!target) return this.findPaxx(device, current);
    const release = parseRelease(await this.github(`repos/${target.repo}/releases/latest`), target.repo);
    if (!release) throw new FirmwareError('GitHub did not name a firmware release');
    const asset = release.assets.find((item) => target.asset.test(item.name) && item.sha256 !== null) ?? null;
    return { latest: release.tag, available: isNewerFirmware(release.tag, current), notesUrl: release.page, asset };
  }

  /** The newest Paxx build on the update channel, and for the firmware profile, this printer is set to. */
  private async findPaxx(device: DeviceView, current: string): Promise<Found> {
    const config = u1FirmwareConfigUrl(device.host);
    const [settings, status, list] = await Promise.all([
      this.json(`${config}api/settings`, 15_000).catch((): JsonObject => ({})),
      this.json(`${config}api/status`, 15_000).catch((): JsonObject => ({})),
      this.github(`repos/${PAXX_REPO}/releases?per_page=20`),
    ]);
    const items = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
    const chosen = items(getPath(settings, 'integrations.items')).find((item) => item.id === 'firmware-upgrade-channel')?.current;
    const development = !paxxVersion(current);
    const channel = chosen === 'stable' || chosen === 'testing' || chosen === 'develop' ? chosen : development ? 'develop' : 'stable';
    const named = items(getPath(status, 'version.items')).find((item) => item.label === 'Profile')?.value;
    const profile = typeof named === 'string' && /^[a-z0-9-]+$/.test(named) ? named : 'extended';
    const file = new RegExp(`^U1_${profile}_(.+)_upgrade\\.bin$`);
    const releases = (Array.isArray(list) ? list : []).flatMap((item) => parseRelease(item, PAXX_REPO) ?? []);
    for (const release of releases) {
      const rolling = release.tag === 'rolling';
      if (channel === 'develop' ? !rolling : rolling || (channel === 'stable' && release.prerelease)) continue;
      const latest = release.assets.map((item) => file.exec(item.name)?.[1]).find((version) => version !== undefined);
      if (!latest) continue;
      // The develop channel has one release, always the newest build; its versions end in a commit, not a number.
      const available = channel === 'develop' ? latest !== current : newer(paxxVersion(latest), paxxVersion(current));
      return { latest, available, notesUrl: release.page, asset: null };
    }
    throw new FirmwareError("Couldn't find a Paxx release for this printer's update channel");
  }

  private async github(path: string): Promise<unknown> {
    return this.request(`https://api.github.com/${path}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'panda-hub' } }, 10_000, async (response) => {
      if (response.status === 403 || response.status === 429) throw new FirmwareError('GitHub is limiting requests from your network. Try again in an hour.');
      if (!response.ok) throw new FirmwareError(`Couldn't check for new firmware: GitHub answered ${response.status}`);
      return JSON.parse(await response.text()) as unknown;
    });
  }

  private json(url: string, timeoutMs: number): Promise<JsonObject> {
    return this.request(url, {}, timeoutMs, async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseJson(await response.text());
    });
  }

  private async request<T>(url: string, init: Omit<Parameters<FirmwareFetch>[1], 'signal'>, timeoutMs: number, read: (response: FirmwareResponse) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await read(await this.deps.fetch(url, { ...init, signal: controller.signal }));
    } finally {
      clearTimeout(timer);
    }
  }
}

function parseJson(text: string): JsonObject {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}
