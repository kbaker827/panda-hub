import { describe, expect, it } from 'vitest';
import { createU1Reader, isPaxxFirmware, readU1, u1FirmwareConfigUrl, u1ScreenUrl } from '../src/devices/u1';
import type { FetchLike } from '../src/links';

const PAXX = '2.2.0-paxx12-develop-f312e3a';

function fakePrinter(version: string, screenStatus: number) {
  const printer = { version, screenStatus, infoFails: false, calls: [] as string[] };
  const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  const fetchFn: FetchLike = async (url) => {
    printer.calls.push(url);
    if (url.includes('/objects/query')) return reply(200, { result: { status: { webhooks: { state: 'ready' } } } });
    if (url.endsWith('/printer/info')) {
      if (printer.infoFails) throw new Error('timeout');
      return reply(200, { result: { software_version: printer.version } });
    }
    if (url === 'http://10.0.0.5/screen/snapshot') return reply(printer.screenStatus, {});
    return reply(404, {});
  };
  return { printer, fetchFn };
}

describe('U1 screen on Paxx firmware', () => {
  it('recognises the firmware by its version', () => {
    expect(isPaxxFirmware(PAXX)).toBe(true);
    expect(isPaxxFirmware('2.2.0')).toBe(false);
    expect(isPaxxFirmware(null)).toBe(false);
  });

  it('serves the screen and its settings on port 80, not the Moonraker port', () => {
    expect(u1ScreenUrl('10.0.0.5:7125')).toBe('http://10.0.0.5/screen/');
    expect(u1FirmwareConfigUrl('10.0.0.5')).toBe('http://10.0.0.5/firmware-config/');
  });

  it.each([[200, 'on'], [401, 'on'], [502, 'off'], [404, null]] as const)('reads a %i from the screen as %s', async (status, expected) => {
    const { fetchFn } = fakePrinter(PAXX, status);
    expect(readU1(await createU1Reader(fetchFn, '10.0.0.5:7125')())).toMatchObject({ klippy: 'ready', firmware: PAXX, remoteScreen: expected });
  });

  it('never asks stock firmware for its screen', async () => {
    const { printer, fetchFn } = fakePrinter('2.2.0', 200);
    expect(readU1(await createU1Reader(fetchFn, '10.0.0.5:7125')())).toMatchObject({ firmware: '2.2.0', remoteScreen: null });
    expect(printer.calls.some((url) => url.includes('/screen/'))).toBe(false);
  });

  it('notices the screen being switched on, without asking on every poll', async () => {
    let time = 0;
    const { printer, fetchFn } = fakePrinter(PAXX, 502);
    const read = createU1Reader(fetchFn, '10.0.0.5:7125', () => time);
    expect(readU1(await read()).remoteScreen).toBe('off');
    printer.screenStatus = 200;
    time = 5_000;
    expect(readU1(await read()).remoteScreen).toBe('off');
    time = 10_000;
    expect(readU1(await read()).remoteScreen).toBe('on');
  });

  it('stays online and keeps the last answer when the firmware check fails', async () => {
    let time = 0;
    const { printer, fetchFn } = fakePrinter(PAXX, 200);
    const read = createU1Reader(fetchFn, '10.0.0.5:7125', () => time);
    await read();
    printer.infoFails = true;
    time = 120_000;
    expect(readU1(await read())).toMatchObject({ klippy: 'ready', remoteScreen: 'on' });
  });
});
