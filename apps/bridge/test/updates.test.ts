import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { UpdateChecker, isNewer, parseVersion, RELEASES_PAGE } from '../src/updates.js';

function fakeGitHub(answers: Array<{ status?: number; body?: unknown } | Error>) {
  const calls: string[] = [];
  const fetch = async (url: string) => {
    calls.push(url);
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    if (next instanceof Error) throw next;
    return { ok: (next.status ?? 200) < 300, status: next.status ?? 200, json: async () => next.body };
  };
  return { fetch, calls };
}

describe('version comparison', () => {
  it('parses plain versions with or without a v', () => {
    expect(parseVersion('v0.4.0')).toEqual([0, 4, 0]);
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('v1.2')).toBeNull();
    expect(parseVersion('nightly')).toBeNull();
  });

  it('compares each part as a number', () => {
    expect(isNewer('v0.10.0', '0.9.0')).toBe(true);
    expect(isNewer('v0.4.0', '0.4.0')).toBe(false);
    expect(isNewer('v0.3.9', '0.4.0')).toBe(false);
    expect(isNewer('v1.0.0', null)).toBe(false);
  });
});

describe('UpdateChecker', () => {
  it('reports a newer release and reuses the answer until it is old', async () => {
    let now = 1000;
    const github = fakeGitHub([
      { body: { tag_name: 'v0.5.0', html_url: `${RELEASES_PAGE}/tag/v0.5.0` } },
      { body: { tag_name: 'v0.5.0', html_url: `${RELEASES_PAGE}/tag/v0.5.0` } },
    ]);
    const checker = new UpdateChecker('0.4.0', { enabled: true, fetch: github.fetch, now: () => now, ttlMs: 60_000 });
    expect(await checker.check()).toMatchObject({ available: true, latest: 'v0.5.0', current: '0.4.0', url: `${RELEASES_PAGE}/tag/v0.5.0`, error: null });
    await checker.check();
    expect(github.calls).toHaveLength(1);
    now += 61_000;
    await checker.check();
    expect(github.calls).toHaveLength(2);
  });

  it('says up to date, checks again when forced, and shares a check already running', async () => {
    const github = fakeGitHub([{ body: { tag_name: 'v0.4.0', html_url: `${RELEASES_PAGE}/tag/v0.4.0` } }, { body: { tag_name: 'v0.4.0' } }]);
    const checker = new UpdateChecker('0.4.0', { enabled: true, fetch: github.fetch });
    const [a, b] = await Promise.all([checker.check(), checker.check()]);
    expect(a).toBe(b);
    expect(a.available).toBe(false);
    expect(github.calls).toHaveLength(1);
    expect((await checker.check(true)).url).toBe(RELEASES_PAGE);
    expect(github.calls).toHaveLength(2);
  });

  it('never links anywhere but the project release page', async () => {
    const github = fakeGitHub([{ body: { tag_name: 'v9.0.0', html_url: 'https://evil.example/download' } }]);
    const checker = new UpdateChecker('0.4.0', { enabled: true, fetch: github.fetch });
    expect((await checker.check()).url).toBe(RELEASES_PAGE);
  });

  it('reports failures and retries them sooner', async () => {
    let now = 0;
    const github = fakeGitHub([new Error('offline'), { status: 403 }, { body: { tag_name: 'latest' } }]);
    const checker = new UpdateChecker('0.4.0', { enabled: true, fetch: github.fetch, now: () => now, retryMs: 1000 });
    expect((await checker.check()).error).toMatch(/offline/);
    await checker.check();
    expect(github.calls).toHaveLength(1);
    now += 1001;
    expect((await checker.check()).error).toMatch(/403/);
    now += 1001;
    expect((await checker.check()).error).toMatch(/release version/);
  });

  it('asks nothing when turned off', async () => {
    const github = fakeGitHub([]);
    const checker = new UpdateChecker('0.4.0', { enabled: false, fetch: github.fetch });
    expect(await checker.check(true)).toMatchObject({ enabled: false, available: false });
    expect(github.calls).toHaveLength(0);
  });
});

describe('update check settings', () => {
  it('is on by default and can be turned off', () => {
    expect(loadConfig([], {}, '/tmp').updateCheck).toBe(true);
    expect(loadConfig(['--no-update-check'], {}, '/tmp').updateCheck).toBe(false);
    expect(loadConfig([], { PANDA_HUB_UPDATE_CHECK: '0' }, '/tmp').updateCheck).toBe(false);
  });
});
