import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isLoopback, loadConfig } from '../src/config.js';
import { DeviceStore } from '../src/store.js';
import { NotLocalError, isAllowedPort, localLookup } from '../src/network.js';
import { MAX_COMMANDS, ValidationError, assertLocalHost, isLocalAddress, parseCommands, parseHost } from '../src/validate.js';

const TOKEN = 'abcdefghijklmnop1234';

describe('loadConfig', () => {
  it('defaults to this computer only, port 8787', () => {
    const config = loadConfig([], {}, '/work');
    expect(config).toMatchObject({ host: '127.0.0.1', port: 8787, token: null, webDir: null });
    expect(config.dataDir).toBe(path.resolve('/work', 'data'));
    expect(isLoopback(config.host)).toBe(true);
  });

  it('reads flags before environment variables', () => {
    const config = loadConfig(['--port', '9000', `--web=dist`], { PANDA_HUB_PORT: '1', PANDA_HUB_DATA: 'd' }, '/work');
    expect(config.port).toBe(9000);
    expect(config.webDir).toBe(path.resolve('/work', 'dist'));
    expect(config.dataDir).toBe(path.resolve('/work', 'd'));
  });

  it('refuses to listen on the network without a strong token', () => {
    expect(() => loadConfig(['--host', '0.0.0.0'], {}, '/')).toThrow(/PANDA_HUB_TOKEN/);
    expect(() => loadConfig(['--host', '0.0.0.0', '--token', 'short'], {}, '/')).toThrow(/16 characters/);
    expect(() => loadConfig(['--host', '0.0.0.0'], { PANDA_HUB_TOKEN: 'has spaces in it, too long' }, '/')).toThrow(/letters, digits/);
    expect(loadConfig(['--host', '0.0.0.0'], { PANDA_HUB_TOKEN: TOKEN }, '/').token).toBe(TOKEN);
  });

  it('rejects a bad port', () => {
    expect(() => loadConfig(['--port', 'http'], {}, '/')).toThrow(/Port/);
  });
});

describe('DeviceStore', () => {
  let dir = '';
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('returns nothing before the first save, then round-trips devices', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'panda-hub-'));
    const store = new DeviceStore(path.join(dir, 'nested'));
    expect(await store.load()).toEqual([]);
    const devices = [{ id: 'a', host: '10.0.0.2', kind: 'breath' as const, name: 'Panda Breath' }];
    await store.save(devices);
    expect(await store.load()).toEqual(devices);
    expect(await readFile(path.join(dir, 'nested', 'devices.json'), 'utf8')).toContain('"breath"');
  });

  it('drops malformed entries and sets aside a file that is not a list', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'panda-hub-'));
    const file = path.join(dir, 'devices.json');
    await writeFile(file, JSON.stringify([{ id: 'a', host: 'h', kind: 'toaster', name: 'x' }, { id: 'b', host: 'h', kind: 'knomi', name: 'k' }]));
    expect(await new DeviceStore(dir).load()).toEqual([{ id: 'b', host: 'h', kind: 'knomi', name: 'k' }]);
    await writeFile(file, '{}');
    await expect(new DeviceStore(dir).load()).resolves.toEqual([]);
  });
});

describe('parseCommands', () => {
  it('accepts commands the app sends', () => {
    const body = {
      commands: [
        { settings: { work_on: true } },
        { settings: { set_temp: 45, target_temp: 45 } },
        { settings: { work_mode: 3, filament_drying_mode: 3, filament_temp: 55, filament_timer: 6, isrunning: 1, drying_running: true } },
        { settings: { rgb_info_brightness: '60', device_wakeup: 1 } },
        { ap: { on: 0 } },
      ],
    };
    expect(parseCommands(body)).toEqual(body.commands);
  });

  it('enforces the same limits as the command builders', () => {
    expect(() => parseCommands({ commands: [{ settings: { target_temp: 999 } }] })).toThrow(/outside its allowed range/);
    expect(() => parseCommands({ commands: [{ settings: { filament_timer: 9999 } }] })).toThrow(/outside/);
    expect(() => parseCommands({ commands: [{ settings: { filament_temp: 200 } }] })).toThrow(/outside/);
    expect(() => parseCommands({ commands: [{ settings: { work_on: 'yes' } }] })).toThrow(/outside/);
    expect(() => parseCommands({ commands: [{ settings: { rgb_info_brightness: '101' } }] })).toThrow(/outside/);
  });

  it('refuses fields and groups the app never sends', () => {
    expect(() => parseCommands({ commands: [{ settings: { factory_reset: 1 } }] })).toThrow(/can't be changed/);
    expect(() => parseCommands({ commands: [{ wifi: { ssid: 'x', password: 'y' } }] })).toThrow(/can't be changed/);
    expect(() => parseCommands({ commands: [{ pwr: { factory: 1 } }] })).toThrow(/can't be changed/);
  });

  it('checks Panda PWR and PopStatus commands and matches them to the device', () => {
    const pwr = { commands: [{ pwr: { countdown_val: 1800, countdown_ctl: 1, auto_poweroff: 1 } }] };
    expect(parseCommands(pwr, 'pwr')).toEqual(pwr.commands);
    expect(() => parseCommands({ commands: [{ pwr: { countdown_val: 90_000 } }] }, 'pwr')).toThrow(/outside/);
    expect(() => parseCommands(pwr, 'breath')).toThrow(/isn't a command this device understands/);
    expect(() => parseCommands({ commands: [{ settings: { work_on: true } }] }, 'status')).toThrow(/understands/);
    expect(() => parseCommands({ commands: [{ rgb_switch: { total_switch: 1 } }] }, 'breath')).toThrow(/understands/);
    expect(() => parseCommands({ commands: [{ settings: { rgb_info_mode: 1 } }] }, 'knomi')).toThrow(/understands/);
    expect(() => parseCommands({ commands: [{ ap: { on: 0 } }] }, 'u1')).toThrow(/understands/);
    expect(parseCommands({ commands: [{ ap: { on: 0 } }] }, 'popknomi')).toHaveLength(1);
    expect(() => parseCommands({ commands: [{ settings: { work_on: true } }] }, 'pwr')).toThrow(/understands/);
    expect(parseCommands({ commands: [{ rgb_switch: { total_switch: 0 } }] }, 'popstatus')).toHaveLength(1);
    expect(() => parseCommands({ commands: [{ printer: { access_code: '1' } }] })).toThrow(/can't be changed/);
  });

  it('rejects malformed bodies', () => {
    expect(() => parseCommands(null)).toThrow(ValidationError);
    expect(() => parseCommands({ commands: [] })).toThrow(/between 1/);
    expect(() => parseCommands({ commands: Array(MAX_COMMANDS + 1).fill({ ap: { on: 0 } }) })).toThrow(/between 1/);
    expect(() => parseCommands({ commands: [{}] })).toThrow(/non-empty/);
    expect(() => parseCommands({ commands: ['x'] })).toThrow(/non-empty/);
    expect(() => parseCommands({ commands: [{ settings: 1 }] })).toThrow(/must be a non-empty object/);
  });
});

describe('assertLocalHost', () => {
  const resolveTo = (...addresses: string[]) => async () => addresses;

  it('allows loopback and home-network addresses', async () => {
    expect(isLocalAddress('192.168.1.4')).toBe(true);
    expect(isLocalAddress('::1')).toBe(true);
    expect(await assertLocalHost('127.0.0.1:18081')).toBe('127.0.0.1:18081');
    expect(await assertLocalHost('PandaBreath.local', resolveTo('10.0.0.8'))).toBe('pandabreath.local');
  });

  it('refuses public, link-local and unresolvable hosts', async () => {
    expect(isLocalAddress('169.254.169.254')).toBe(false);
    await expect(assertLocalHost('8.8.8.8')).rejects.toThrow(/home network/);
    await expect(assertLocalHost('169.254.169.254')).rejects.toThrow(/home network/);
    await expect(assertLocalHost('sneaky.example', resolveTo('10.0.0.8', '93.184.216.34'))).rejects.toThrow(/home network/);
    await expect(assertLocalHost('nothing.example', async () => { throw new Error('ENOTFOUND'); })).rejects.toThrow(/Couldn't find/);
    await expect(assertLocalHost('bad host')).rejects.toThrow(ValidationError);
  });
});

describe('parseHost', () => {
  it('needs a non-empty host string', () => {
    expect(parseHost({ host: '10.0.0.2' })).toBe('10.0.0.2');
    expect(() => parseHost({ host: ' ' })).toThrow(ValidationError);
    expect(() => parseHost({})).toThrow(ValidationError);
  });
});

describe('network safeguards', () => {
  it('allows only device ports, plus simulator ports on this computer', () => {
    expect(isAllowedPort(null, '192.168.1.5')).toBe(true);
    expect(isAllowedPort(7125, '192.168.1.5')).toBe(true);
    expect(isAllowedPort(1883, '10.0.0.5')).toBe(true);
    expect(isAllowedPort(6379, '127.0.0.1')).toBe(false);
    expect(isAllowedPort(8787, '127.0.0.1')).toBe(false);
    expect(isAllowedPort(18084, '127.0.0.1')).toBe(true);
    expect(isAllowedPort(18084, '192.168.1.5')).toBe(false);
  });

  it('refuses a device address on another port', async () => {
    await expect(assertLocalHost('127.0.0.1:6379')).rejects.toThrow(/Port 6379/);
    await expect(assertLocalHost('127.0.0.1:18085')).resolves.toBe('127.0.0.1:18085');
  });

  it('checks every name lookup, not just the first', async () => {
    const lookup = (name: string) =>
      new Promise<string>((resolve, reject) => localLookup(name, {}, (error, address) => (error ? reject(error) : resolve(address as string))));
    await expect(lookup('localhost')).resolves.toMatch(/^(127\.0\.0\.1|::1)$/);
    await expect(lookup('8.8.8.8')).rejects.toBeInstanceOf(NotLocalError);
    const all = await new Promise((resolve) => localLookup('localhost', { all: true }, (_error, addresses) => resolve(addresses)));
    expect(Array.isArray(all)).toBe(true);
  });
});

describe('IPv6 link-local answers', () => {
  it('ignores fe80:: next to a home address, and still refuses public ones', async () => {
    const { assertLocalHost: check } = await import('../src/validate.js');
    const { usableAddresses } = await import('../src/network.js');
    expect(usableAddresses(['192.168.1.50', 'fe80::1a2b:3c4d'])).toEqual(['192.168.1.50']);
    expect(usableAddresses(['fe80::1'])).toBeNull();
    expect(usableAddresses(['192.168.1.50', '8.8.8.8'])).toBeNull();
    expect(usableAddresses(['fd12:3456::1'])).toEqual(['fd12:3456::1']);
    await expect(check('snapmaker-u1.local:7125', async () => ['192.168.1.50', 'fe80::1'])).resolves.toBe('snapmaker-u1.local:7125');
    await expect(check('evil.example', async () => ['192.168.1.50', '2001:db8::1'])).rejects.toThrow("isn't on your home network");
  });
});

describe('DeviceStore', () => {
  it('sets a damaged file aside instead of refusing to start', async () => {
    const { mkdtemp, writeFile, readdir } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const { DeviceStore } = await import('../src/store.js');
    const dir = await mkdtemp(path.join(tmpdir(), 'panda-store-'));
    await writeFile(path.join(dir, 'devices.json'), '{"half": ', 'utf8');
    const warnings: string[] = [];
    const store = new DeviceStore(dir, (message) => warnings.push(message));
    await expect(store.load()).resolves.toEqual([]);
    expect(warnings[0]).toContain('damaged');
    expect((await readdir(dir)).some((name) => name.startsWith('devices.json.damaged-'))).toBe(true);
  });
});
