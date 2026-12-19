/**
 * Checks GitHub for a newer Panda Hub release. Used by the bridge (turn it off with
 * --no-update-check or PANDA_HUB_UPDATE_CHECK=0) and by the phone apps, which aren't in a store.
 * This and the device firmware checks (firmware.ts) are the only requests Panda Hub makes outside the home network.
 */

export const RELEASES_URL = 'https://api.github.com/repos/kbaker827/panda-hub/releases/latest';
/** Where people download releases; links from GitHub's answer must start here. */
export const RELEASES_PAGE = 'https://github.com/kbaker827/panda-hub/releases';

export interface UpdateInfo {
  /** False when the user turned update checks off. */
  readonly enabled: boolean;
  readonly current: string | null;
  readonly latest: string | null;
  readonly available: boolean;
  /** The release page to download from. */
  readonly url: string | null;
  readonly checkedAt: number | null;
  readonly error: string | null;
  /** The file to download for this platform, when the release has one (e.g. the Android APK). */
  readonly downloadUrl?: string | null;
  /** This copy updates itself (installed Windows app, Linux AppImage); it only needs a restart. */
  readonly selfUpdating?: boolean;
  /** A downloaded update is waiting for a restart. */
  readonly readyToInstall?: boolean;
}

type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface UpdateCheckerOptions {
  readonly enabled: boolean;
  readonly fetch?: FetchFn;
  readonly now?: () => number;
  /** How long a successful answer is reused. */
  readonly ttlMs?: number;
  /** How long to wait before trying again after a failed check. */
  readonly retryMs?: number;
  readonly timeoutMs?: number;
  /** Picks this platform's file from the release's assets, e.g. the .apk on Android. */
  readonly pickAsset?: (names: readonly string[]) => string | null;
  readonly userAgent?: string;
}

/** "v1.2.3" → [1, 2, 3]; null for anything that isn't a plain version. */
export function parseVersion(text: string | null | undefined): readonly number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec((text ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

/** True when `latest` is a newer version than `current`. */
export function isNewer(latest: string | null, current: string | null): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

export class UpdateChecker {
  private last: UpdateInfo;
  private running: Promise<UpdateInfo> | null = null;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly retryMs: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly current: string | null,
    private readonly options: UpdateCheckerOptions,
  ) {
    this.fetchFn = options.fetch ?? (globalThis.fetch as unknown as FetchFn);
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 6 * 60 * 60 * 1000;
    this.retryMs = options.retryMs ?? 15 * 60 * 1000;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.last = { enabled: options.enabled, current, latest: null, available: false, url: null, checkedAt: null, error: null };
  }

  /** The cached answer, refreshed when it's old. `force` checks now, e.g. for a "Check for updates" button. */
  check(force = false): Promise<UpdateInfo> {
    if (!this.options.enabled) return Promise.resolve(this.last);
    const age = this.last.checkedAt === null ? Infinity : this.now() - this.last.checkedAt;
    const fresh = this.last.error === null ? age < this.ttlMs : age < this.retryMs;
    if (fresh && !force) return Promise.resolve(this.last);
    if (!this.running) {
      this.running = this.fetchLatest().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  /** A download link for this platform's file, only from this project's own releases. */
  private pickDownload(assets: unknown): string | null {
    if (!this.options.pickAsset || !Array.isArray(assets)) return null;
    const files = assets.flatMap((asset) =>
      typeof asset === 'object' && asset !== null && typeof (asset as { name?: unknown }).name === 'string' && typeof (asset as { browser_download_url?: unknown }).browser_download_url === 'string'
        ? [{ name: (asset as { name: string }).name, url: (asset as { browser_download_url: string }).browser_download_url }]
        : [],
    );
    const name = this.options.pickAsset(files.map((file) => file.name));
    const url = files.find((file) => file.name === name)?.url ?? null;
    return url && url.startsWith(`${RELEASES_PAGE}/download/`) ? url : null;
  }

  private async fetchLatest(): Promise<UpdateInfo> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(RELEASES_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': this.options.userAgent ?? 'panda-hub-bridge' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const body = (await response.json()) as { tag_name?: unknown; html_url?: unknown; assets?: unknown };
      const latest = typeof body.tag_name === 'string' && parseVersion(body.tag_name) ? body.tag_name : null;
      if (!latest) throw new Error('GitHub did not name a release version');
      // Only ever link to this project's own release pages.
      const url = typeof body.html_url === 'string' && body.html_url.startsWith(`${RELEASES_PAGE}/`) ? body.html_url : RELEASES_PAGE;
      this.last = { ...this.last, latest, available: isNewer(latest, this.current), url, downloadUrl: this.pickDownload(body.assets), checkedAt: this.now(), error: null };
    } catch (error) {
      const message = error instanceof Error && error.name !== 'AbortError' ? error.message : 'GitHub did not answer in time';
      this.last = { ...this.last, checkedAt: this.now(), error: `Couldn't check for updates: ${message}` };
    } finally {
      clearTimeout(timer);
    }
    return this.last;
  }
}
