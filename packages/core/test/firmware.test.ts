import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FirmwareError, FirmwareManager, isNewerFirmware, type FirmwareFetch, type FirmwareStatus } from '../src/firmware';
import { readDevice } from '../src/identify';
import type { DeviceKind } from '../src/identify';
import type { DeviceView } from '../src/registry';

const IMAGE = Uint8Array.from([0xe9, 1, 2, 3, 4, 5, 6, 7]);
const digest = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

function release(repo: string, tag: string, files: { name: string; digest?: string | null; size?: number; url?: string }[], prerelease = false) {
  return {
    tag_name: tag, prerelease, html_url: `https://github.com/${repo}/releases/tag/${tag}`,
    assets: files.map((file) => ({
      name: file.name, size: file.size ?? IMAGE.length, digest: file.digest === undefined ? digest(IMAGE) : file.digest,
      browser_download_url: file.url ?? `https://github.com/${repo}/releases/download/${tag}/${file.name}`,
    })),
  };
}

const DRAGON = 'plastikman/DragonBreath';
const dragonRelease = (file: Parameters<typeof release>[2][number] = { name: 'dragonbreath-v1.1.21.bin' }) =>
  release(DRAGON, 'v1.1.21', [{ name: 'dragonbreath-v1.1.21-factory.bin' }, file]);

function setup(kind: DeviceKind, raw: Record<string, unknown>, options: { release?: unknown; image?: Uint8Array; enabled?: boolean } = {}) {
  const world = {
    raw, status: 'open' as DeviceView['status'], release: options.release ?? dragonRelease(), image: options.image ?? IMAGE, githubStatus: 200, time: 0,
    comesBackAs: 'v1.1.21' as string | null, upload: [{ status: 200, body: '{}' }] as ({ status: number; body: string } | Error)[],
    calls: [] as { url: string; method: string; headers: Record<string, string>; body?: Uint8Array }[], pages: {} as Record<string, unknown>,
  };
  let flashed = false;
  const reply = (status: number, text: string, bytes?: Uint8Array) => ({
    ok: status < 300, status, text: async () => text, arrayBuffer: async () => Uint8Array.from(bytes ?? []).buffer,
  });
  const fetch: FirmwareFetch = async (url, init) => {
    world.calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    if (url.startsWith('https://api.github.com/')) return reply(world.githubStatus, JSON.stringify(world.release));
    if (url.startsWith('https://github.com/')) return reply(200, '', world.image);
    if (init.method === 'POST') {
      const next = world.upload.shift() ?? { status: 500, body: '' };
      if (next instanceof Error) {
        flashed = true;
        throw next;
      }
      flashed ||= next.status === 200;
      return reply(next.status, next.body);
    }
    if (url.endsWith('/api/v2/info')) return reply(200, JSON.stringify({ firmware: flashed ? world.comesBackAs : 'v1.1.19' }));
    const page = world.pages[url];
    return page === undefined ? reply(404, '') : reply(200, JSON.stringify(page));
  };
  const device = (): DeviceView => ({
    id: 'd', host: '10.0.0.9', kind, name: 'Heater', status: world.status, error: null, lastMessageAt: null, state: readDevice(kind, world.raw as never), raw: world.raw as never,
  });
  const manager = new FirmwareManager({ fetch, device, enabled: options.enabled ?? true, now: () => world.time, sleep: async () => undefined });
  const finish = async (): Promise<FirmwareStatus> => {
    for (let i = 0; i < 500; i += 1) {
      const status = await manager.status('d');
      if (status.job?.stage === 'done' || status.job?.stage === 'failed') return status;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    throw new Error('never finished');
  };
  return { world, manager, finish, uploads: () => world.calls.filter((call) => call.method === 'POST') };
}

const idle = { firmware: 'v1.1.19', sensors: {}, heater: { output: false }, drying: { active: false } };

describe('firmware versions', () => {
  it('offers only newer release builds', () => {
    expect(isNewerFirmware('v1.1.21', 'v1.1.19')).toBe(true);
    expect(isNewerFirmware('v1.1.9', 'v1.1.19')).toBe(false);
    expect(isNewerFirmware('01.00.00.02', '01.00.00.01')).toBe(true);
    expect(isNewerFirmware('01.00.00.01', '01.00.00.01')).toBe(false);
    expect(isNewerFirmware('v1.1.21', 'v1.1.19-3-gabc1234-dirty')).toBe(false);
  });
});

describe('updating a device from the app', () => {
  it('finds the update, then downloads, uploads and waits for the new version', async () => {
    const { world, manager, finish, uploads } = setup('dragonbreath', idle);
    expect(await manager.status('d')).toMatchObject({ method: 'app', current: 'v1.1.19', latest: 'v1.1.21', available: true, error: null, job: null });
    expect((await manager.install('d', 'v1.1.21')).job).toMatchObject({ version: 'v1.1.21', error: null });
    await expect(manager.install('d', 'v1.1.21')).rejects.toThrow('already updating');
    expect((await finish()).job).toEqual({ stage: 'done', version: 'v1.1.21', error: null });
    expect(uploads()).toHaveLength(1);
    expect(uploads()[0]).toMatchObject({ url: 'http://10.0.0.9/api/v1/system/update', headers: { 'X-DragonBreath-Auth': 'web' }, body: IMAGE });
    expect(world.calls.some((call) => call.url.includes('factory'))).toBe(false);
  });

  it('sends PopKnomi firmware the way its own page does', async () => {
    const { world, manager, finish, uploads } = setup('popknomi', { settings: { fw_version: '01.00.00.01' } }, {
      release: release('bigtreetech/PopKnomi', '01.00.00.02', [{ name: 'pop_knomi_01.00.00.02.img' }, { name: 'pop_knomi_01.00.00.02.bin' }]),
    });
    await manager.install('d', '01.00.00.02');
    world.raw = { settings: { fw_version: '01.00.00.02' } };
    expect((await finish()).job?.stage).toBe('done');
    expect(uploads()[0]).toMatchObject({ url: 'http://10.0.0.9/ota', headers: { 'OTA-Type': 'ota_fw' } });
  });

  it('reuses GitHub’s answer until it is old or a check is asked for', async () => {
    const { world, manager } = setup('dragonbreath', idle);
    const asked = () => world.calls.filter((call) => call.url.startsWith('https://api.github.com/')).length;
    await Promise.all([manager.status('d'), manager.status('d')]);
    await manager.status('d');
    expect(asked()).toBe(1);
    await manager.status('d', true);
    world.time = 7 * 60 * 60 * 1000;
    await manager.status('d');
    expect(asked()).toBe(3);
  });

  it.each([
    ['a changed file', { image: Uint8Array.from([0xe9, 9, 9, 9, 9, 9, 9, 9]) }, 'checksum'],
    ['a file that is not firmware', { image: new Uint8Array(8), release: dragonRelease({ name: 'dragonbreath-v1.1.21.bin', digest: digest(new Uint8Array(8)) }) }, "isn't a firmware image"],
    ['a file too big for the device', { release: dragonRelease({ name: 'dragonbreath-v1.1.21.bin', size: 5_000_000 }) }, 'too big'],
  ])('never uploads %s', async (_name, options, message) => {
    const { manager, finish, uploads } = setup('dragonbreath', idle, options);
    await manager.install('d', 'v1.1.21');
    expect((await finish()).job).toMatchObject({ stage: 'failed', error: expect.stringContaining(message) });
    expect(uploads()).toHaveLength(0);
  });

  it.each([
    ['has no checksum', { name: 'dragonbreath-v1.1.21.bin', digest: null }],
    ['comes from somewhere else', { name: 'dragonbreath-v1.1.21.bin', url: 'https://evil.example/dragonbreath-v1.1.21.bin' }],
  ])('refuses a file that %s', async (_name, file) => {
    const { manager, uploads } = setup('dragonbreath', idle, { release: dragonRelease(file) });
    await expect(manager.install('d', 'v1.1.21')).rejects.toThrow("wasn't installed");
    expect((await manager.status('d')).job).toBeNull();
    expect(uploads()).toHaveLength(0);
  });

  it('refuses while heating, drying, offline, or when the release changed', async () => {
    const { world, manager, uploads } = setup('dragonbreath', { ...idle, heater: { output: true } });
    await expect(manager.install('d', 'v1.1.21')).rejects.toThrow('Turn the heater off');
    world.raw = { ...idle, drying: { active: true } };
    await expect(manager.install('d', 'v1.1.21')).rejects.toThrow('Turn the heater off');
    world.raw = idle;
    world.status = 'closed';
    await expect(manager.install('d', 'v1.1.21')).rejects.toThrow('offline');
    world.status = 'open';
    await expect(manager.install('d', 'v1.1.20')).rejects.toThrow('has changed');
    expect(uploads()).toHaveLength(0);
  });

  it('passes on why the device refused', async () => {
    const { world, manager, finish } = setup('dragonbreath', idle);
    world.upload = [{ status: 409, body: '{"error":"heater_active","message":"turn the heater off first"}' }];
    await manager.install('d', 'v1.1.21');
    expect((await finish()).job?.error).toContain('turn the heater off first');
    world.upload = [{ status: 403, body: '' }];
    await manager.install('d', 'v1.1.21');
    expect((await finish()).job?.error).toContain('control token');
  });

  it('uses the documented address on firmware without the web page’s one, and survives a restart mid-answer', async () => {
    const { world, manager, finish, uploads } = setup('dragonbreath', idle);
    world.upload = [{ status: 404, body: '' }, new Error('connection reset')];
    await manager.install('d', 'v1.1.21');
    expect((await finish()).job?.stage).toBe('done');
    expect(uploads().map((call) => call.url)).toEqual(['http://10.0.0.9/api/v1/system/update', 'http://10.0.0.9/update']);
  });

  it('does not claim success when the old version comes back', async () => {
    const { world, manager, finish } = setup('dragonbreath', idle);
    world.comesBackAs = 'v1.1.19';
    await manager.install('d', 'v1.1.21');
    expect((await finish()).job).toMatchObject({ stage: 'failed', error: expect.stringContaining("didn't report v1.1.21") });
  });

  it('explains a failed check and leaves other devices alone', async () => {
    const limited = setup('dragonbreath', idle);
    limited.world.githubStatus = 403;
    expect((await limited.manager.status('d')).error).toContain('limiting');
    await expect(limited.manager.install('d', 'v1.1.21')).rejects.toBeInstanceOf(FirmwareError);
    const breath = setup('breath', { settings: { fw_version: 'V1.0.4' } });
    expect(await breath.manager.status('d')).toMatchObject({ method: null, available: false });
    await expect(breath.manager.install('d', 'V1.0.5')).rejects.toThrow("can't install");
    expect(breath.world.calls).toHaveLength(0);
    const off = setup('dragonbreath', idle, { enabled: false });
    expect(await off.manager.status('d')).toMatchObject({ enabled: false, latest: null });
    await expect(off.manager.install('d', 'v1.1.21')).rejects.toThrow('turned off');
    expect(off.world.calls).toHaveLength(0);
  });
});

describe('Snapmaker U1 on Paxx firmware', () => {
  const repo = 'paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware';
  const file = (version: string, profile = 'extended') => ({ name: `U1_${profile}_${version}_upgrade.bin` });
  const releases = [
    release(repo, 'rolling', [file('2.2.0-paxx12-develop-bbbbbbb', 'extended-afc'), file('2.2.0-paxx12-develop-aaaaaaa')], true),
    release(repo, 'v2.1.2-paxx12-25', [file('2.1.2-paxx12-25')], true),
    release(repo, 'v2.0.0-paxx12-24', [file('2.0.0-paxx12-24')]),
  ];
  const u1 = (version: string, channel?: string, profile = 'extended') => {
    const made = setup('u1', { firmware: { version } }, { release: releases });
    if (channel) {
      made.world.pages['http://10.0.0.9/firmware-config/api/settings'] = { integrations: { items: [{ id: 'firmware-upgrade-channel', current: channel }] } };
      made.world.pages['http://10.0.0.9/firmware-config/api/status'] = { version: { items: [{ label: 'Profile', value: profile }] } };
    }
    return made.manager;
  };

  it.each([
    ['2.2.0-paxx12-develop-1111111', 'develop', '2.2.0-paxx12-develop-aaaaaaa', true],
    ['2.2.0-paxx12-develop-aaaaaaa', 'develop', '2.2.0-paxx12-develop-aaaaaaa', false],
    ['2.0.0-paxx12-23', 'stable', '2.0.0-paxx12-24', true],
    ['2.0.0-paxx12-24', 'stable', '2.0.0-paxx12-24', false],
    ['2.0.0-paxx12-24', 'testing', '2.1.2-paxx12-25', true],
    ['2.2.0-paxx12-develop-1111111', undefined, '2.2.0-paxx12-develop-aaaaaaa', true],
  ])('%s on the %s channel: latest is %s', async (current, channel, latest, available) => {
    expect(await u1(current, channel).status('d')).toMatchObject({ method: 'printer', latest, available, error: null });
  });

  it('follows the printer’s firmware profile, and never installs on the printer itself', async () => {
    const manager = u1('2.2.0-paxx12-develop-1111111', 'develop', 'extended-afc');
    expect(await manager.status('d')).toMatchObject({ latest: '2.2.0-paxx12-develop-bbbbbbb' });
    await expect(manager.install('d', '2.2.0-paxx12-develop-bbbbbbb')).rejects.toThrow("can't install");
  });

  it('has nothing to say about stock firmware', async () => {
    expect(await u1('2.2.0').status('d')).toMatchObject({ method: null });
  });
});
