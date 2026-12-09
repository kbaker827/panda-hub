import { describe, expect, it } from 'vitest';
import { CATALOG, DEFAULT_HOSTNAMES, catalogEntry, kindFromName } from '../src/catalog';
import { deriveDeviceId, displayName, identifyKind, readDevice } from '../src/identify';
import { pwrCommands, readPwr, readPwrOverHttp, writePwrOverHttp } from '../src/devices/pwr';
import { readSensePro } from '../src/devices/sensepro';
import { moonrakerBaseUrl, readU1, readU1OverHttp } from '../src/devices/u1';
import { popStatusCommands, readPopStatus } from '../src/devices/popstatus';
import { isDeviceRecord } from '../src/registry';
import type { FetchLike } from '../src/links';

type Call = { url: string; method?: string; body?: string };

function fakeFetch(routes: Record<string, unknown>, calls: Call[] = []): FetchLike {
  return async (url, init) => {
    calls.push({ url, method: init?.method, body: init?.body });
    const key = Object.keys(routes).find((path) => url.endsWith(path));
    if (key === undefined) return { ok: false, status: 404, text: async () => 'not found' };
    const value = routes[key];
    return { ok: true, status: 200, text: async () => (typeof value === 'string' ? value : JSON.stringify(value)) };
  };
}

describe('catalog', () => {
  it('splits every product into the Panda or Pop family', () => {
    const pop = CATALOG.filter((entry) => entry.family === 'pop').map((entry) => entry.kind);
    expect(pop).toEqual(['popstatus', 'popknomi', 'u1']);
    expect(CATALOG.filter((entry) => entry.family === 'panda')).toHaveLength(7);
    expect(catalogEntry('nope' as never).kind).toBe('unknown');
    expect(DEFAULT_HOSTNAMES).toContain('PopStatus.local');
  });

  it('matches names, preferring the most specific hint', () => {
    expect(kindFromName('Panda_Knomi_3D_A1B2C3D4E5F6')).toBe('knomi3d');
    expect(kindFromName('PandaKnomi.local')).toBe('knomi');
    expect(kindFromName('PandaPWR_ABCDEF')).toBe('pwr');
    expect(kindFromName('u1_status_2026_05_15')).toBe('popstatus');
    expect(kindFromName('Pop_Knomi_0011')).toBe('popknomi');
    expect(kindFromName('router')).toBe('unknown');
  });
});

describe('identify for the new devices', () => {
  it('tells PopStatus from Panda Status by its names', () => {
    expect(identifyKind({ settings: { list2: [] }, ap: { ssid: 'PopStatus_A1B2C3D4E5F6' } })).toBe('popstatus');
    expect(identifyKind({ settings: { list2: [] } })).toBe('status');
    expect(identifyKind({ rgb_switch: { total_switch: 1 }, settings: { fw_version: 'u1_status_2026_05_15' } })).toBe('popstatus');
    expect(identifyKind({ sta: { hostname: 'PandaKnomi3D' } })).toBe('knomi3d');
    expect(identifyKind({ sta: { hostname: 'menu1-light' } })).toBe('unknown');
    expect(identifyKind({}, 'PandaPWR_ABCDEF')).toBe('unknown');
  });

  it('uses the Panda PWR hotspot code as its id', () => {
    expect(deriveDeviceId({ info: { ap_ssid: 'PandaPWR_ABCDEF' } }, '10.0.0.9')).toBe('pwr-abcdef');
  });

  it('reads every kind and names it from the catalog', () => {
    for (const entry of CATALOG) expect(readDevice(entry.kind, {}).kind).toBe(entry.kind);
    expect(displayName('u1', {})).toBe('Snapmaker U1');
    expect(isDeviceRecord({ id: 'a', host: 'h', name: 'n', kind: 'sensepro' })).toBe(true);
  });
});

describe('Panda PWR', () => {
  const ele = { power_state: '1', usb_state: 0, power: '41.5', voltage: 230.1, current: '0.18', ele: 1.25, countdown: 600, countdown_state: 3, auto_poweroff: 1 };

  it('reads power, energy and the shutdown timer', () => {
    const state = readPwr({ ele, info: { fw_version: '1.0.2', sta_ip: '10.0.0.9' } });
    expect(state).toMatchObject({ powerOn: true, usbOn: false, watts: 41.5, volts: 230.1, amps: 0.18, energyKwh: 1.25, firmware: '1.0.2' });
    expect(state.countdown).toEqual({ state: 'paused', seconds: 600, autoPowerOff: true });
    expect(readPwr({}).countdown.state).toBe('unknown');
    expect([0, 1, 2].map((value) => readPwr({ ele: { countdown_state: value } }).countdown.state)).toEqual(['stopped', 'running', 'paused-by-touch']);
  });

  it('builds commands with the timer limits', () => {
    expect(pwrCommands.power(true)).toEqual([{ pwr: { power: 1 } }]);
    expect(pwrCommands.usb(false)).toEqual([{ pwr: { usb: 0 } }]);
    expect(pwrCommands.startCountdown(1800)).toEqual([{ pwr: { countdown_val: 1800, countdown_ctl: 1, auto_poweroff: 1 } }]);
    expect(() => pwrCommands.startCountdown(86_401)).toThrow(RangeError);
    expect(pwrCommands.pauseCountdown()[0]).toEqual({ pwr: { countdown_ctl: 3, auto_poweroff: 1 } });
    expect(pwrCommands.resumeCountdown()[0]).toEqual({ pwr: { countdown_ctl: 1, auto_poweroff: 1 } });
    expect(pwrCommands.stopCountdown()[0]).toEqual({ pwr: { countdown_ctl: 0, auto_poweroff: 0 } });
    expect(pwrCommands.resetEnergy()[0]).toEqual({ pwr: { reset_usage: 1 } });
  });

  it('reads over HTTP and drops the hotspot password', async () => {
    const reply = { ap_ssid: 'PandaPWR_ABCDEF', ap_password: '987654321', psk: 'x', ap: { password: 'y' }, fw_version: '1' };
    const state = await readPwrOverHttp(fakeFetch({ '/update_ele_data': ele, '/get_state': reply }), '10.0.0.9');
    expect(state.info).toEqual({ ap_ssid: 'PandaPWR_ABCDEF', fw_version: '1' });
    expect(JSON.stringify(state)).not.toMatch(/987654321|"y"|psk/);
  });

  it('posts commands as a form body and rejects other shapes', async () => {
    const calls: Call[] = [];
    await writePwrOverHttp(fakeFetch({ '/set': 'ok' }, calls), '10.0.0.9', pwrCommands.startCountdown(60));
    expect(calls[0]).toEqual({ url: 'http://10.0.0.9/set', method: 'POST', body: 'countdown_val=60&countdown_ctl=1&auto_poweroff=1' });
    await expect(writePwrOverHttp(fakeFetch({}), '10.0.0.9', [{ settings: {} }])).rejects.toThrow('Panda PWR');
    await expect(writePwrOverHttp(fakeFetch({}), '10.0.0.9', pwrCommands.power(true))).rejects.toThrow('HTTP 404');
  });
});

describe('Panda Sense Pro', () => {
  it('reads all eight readings', () => {
    const state = readSensePro({ sensor: { temper: 24.5, humidity: 41, 'pm2.5': 3, pm10: 5, co2: 620, etvoc: 0.1, ch2o: 0.01, aqi: 12 } });
    expect(state).toEqual({ kind: 'sensepro', temperature: 24.5, humidity: 41, pm25: 3, pm10: 5, co2: 620, etvoc: 0.1, formaldehyde: 0.01, aqi: 12 });
    expect(readSensePro({}).pm25).toBeNull();
  });
});

describe('Snapmaker U1', () => {
  const status = {
    webhooks: { state: 'ready' },
    print_stats: { state: 'printing', filename: 'cube.gcode', print_duration: 120, info: { current_layer: 3, total_layer: 90 } },
    display_status: { progress: 0.25 },
    heater_bed: { temperature: 60, target: 60 },
    extruder: { temperature: 220, target: 220 },
    extruder1: { temperature: 30, target: 0 },
  };

  it('reads print progress and every nozzle', () => {
    const state = readU1(status);
    expect(state).toMatchObject({ klippy: 'ready', printState: 'printing', filename: 'cube.gcode', progress: 0.25, layer: { current: 3, total: 90 } });
    expect(state.nozzles).toEqual([
      { name: 'Nozzle 1', temp: 220, target: 220 },
      { name: 'Nozzle 2', temp: 30, target: 0 },
    ]);
  });

  it('queries Moonraker on port 7125 unless told otherwise', async () => {
    expect(moonrakerBaseUrl('10.0.0.5')).toBe('http://10.0.0.5:7125');
    expect(moonrakerBaseUrl('10.0.0.5:8080')).toBe('http://10.0.0.5:8080');
    const calls: Call[] = [];
    expect(await readU1OverHttp(fakeFetch({ '': { result: { status } } }, calls), '10.0.0.5')).toEqual(status);
    expect(calls[0]?.url).toContain('/printer/objects/query?webhooks&print_stats');
    await expect(readU1OverHttp(fakeFetch({ '': { result: {} } }), '10.0.0.5')).rejects.toThrow('printer status');
  });
});

describe('PopStatus', () => {
  it('reads the light switch and reuses the Panda Status brightness', () => {
    const state = readPopStatus({ rgb_switch: { total_switch: 1 }, settings: { list2: [{}, { brightness: 40 }], current_mode: 1 } });
    expect(state).toMatchObject({ kind: 'popstatus', lightOn: true, brightness: 40, effect: 1 });
    expect(popStatusCommands.light(false)).toEqual([{ rgb_switch: { total_switch: 0 } }]);
    expect(popStatusCommands.setBrightness(0)).toHaveLength(1);
  });
});
