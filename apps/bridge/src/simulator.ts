/**
 * Fake Panda devices for development without hardware.
 * Run `npm run simulate`, then add the addresses it prints in the app or bridge:
 * Panda Breath, Status and Knomi on 18081-18083, PopStatus and PopKnomi on 18086-18087 (WebSocket),
 * Panda PWR on 18084 (HTTP), a Snapmaker U1's Moonraker on 18085, a Panda Touch page on 18088
 * and a Panda Breath with DragonBreath firmware on 18089.
 * There is no Panda Sense Pro here: it needs an MQTT broker.
 * Behaviour follows the documented protocol; real firmware may differ (see docs/protocol.md).
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { isObject, mergeState, parseMessage, type JsonObject } from '@panda-hub/core';

interface FakeDevice {
  readonly port: number;
  state: JsonObject;
  tick?: (state: JsonObject) => JsonObject;
}

const printer = { name: 'Workshop X1C', sn: '00M00A000000001', ip: '192.168.1.50', state: 'RUNNING' };

const devices: FakeDevice[] = [
  {
    port: 18081,
    state: {
      settings: {
        fw_version: 'V1.0.4',
        work_on: true,
        work_mode: 2,
        cal_warehouse_temp: 31.5,
        warehouse_temper: 32.1,
        cal_ptc_temp: 64,
        target_temp: 45,
        hotbedtemp: 50,
        filament_drying_mode: 1,
        drying_running: false,
        remaining_seconds: 0,
        ptc_sensor_status: 0,
      },
      printer,
      sta: { ip: '127.0.0.1', hostname: 'PandaBreath', state: 'connected' },
      ap: { on: 0, ssid: 'Panda_Breath_0A1B2C3D4E5F' },
    },
    tick: (state) => {
      const settings = isObject(state.settings) ? state.settings : {};
      const on = settings.work_on === true;
      const target = typeof settings.target_temp === 'number' ? settings.target_temp : 40;
      const chamber = typeof settings.cal_warehouse_temp === 'number' ? settings.cal_warehouse_temp : 25;
      const goal = on ? target : 24;
      const next = Math.round((chamber + (goal - chamber) * 0.08) * 10) / 10;
      const remaining = typeof settings.remaining_seconds === 'number' ? settings.remaining_seconds : 0;
      return {
        settings: {
          cal_warehouse_temp: next,
          warehouse_temper: Math.round((next + 0.6) * 10) / 10,
          cal_ptc_temp: on ? Math.min(120, next + 35) : next,
          remaining_seconds: settings.drying_running === true ? Math.max(0, remaining - 2) : remaining,
        },
      };
    },
  },
  {
    port: 18082,
    state: {
      settings: { fw_version: 'V1.0.1', current_mode: 1, rgb_info_mode: 1, list2: [{ brightness: 100 }, { brightness: 60 }] },
      printer,
      sta: { ip: '127.0.0.1', hostname: 'PandaStatus', state: 'connected' },
      ap: { on: 0, ssid: 'Panda_Status_1A2B3C4D5E6F' },
    },
  },
  {
    port: 18083,
    state: {
      settings: { fw_version: 'v1.0.5' },
      printer,
      sta: { ip: '127.0.0.1', hostname: 'PandaKnomi', state: 'connected' },
      ap: { on: 0, ssid: 'Panda_Knomi_2A3B4C5D6E7F' },
    },
  },
  {
    port: 18086,
    state: {
      settings: { fw_version: 'u1_status_2026_05_15', current_mode: 1, rgb_info_mode: 1, list2: [{ brightness: 100 }, { brightness: 25 }] },
      rgb_switch: { total_switch: 1 },
      sta: { ip: '127.0.0.1', hostname: 'PopStatus', state: 'connected' },
      ap: { on: 0, ssid: 'PopStatus_3A4B5C6D7E8F' },
    },
  },
  {
    port: 18087,
    state: {
      settings: { fw_version: '01.00.00.00' },
      sta: { ip: '127.0.0.1', hostname: 'PopKnomi', state: 'connected' },
      ap: { on: 0, ssid: 'Pop_Knomi_4A5B6C7D8E9F' },
    },
  },
];

/** Translate commands into the read-back fields the real device would report. */
function applyCommand(state: JsonObject, command: JsonObject): JsonObject {
  const settings = isObject(command.settings) ? { ...command.settings } : null;
  if (settings) {
    if (typeof settings.set_temp === 'number') settings.target_temp = settings.set_temp;
    if (typeof settings.isrunning === 'number') {
      settings.drying_running = settings.isrunning === 1;
      if (settings.isrunning === 1 && typeof settings.filament_timer === 'number') {
        settings.remaining_seconds = settings.filament_timer * 3600;
        settings.target_temp = settings.filament_temp;
        settings.work_on = true;
      }
    }
    if (typeof settings.rgb_info_brightness === 'string') {
      settings.list2 = [{ brightness: 100 }, { brightness: Number(settings.rgb_info_brightness) }];
    }
    if (typeof settings.rgb_info_mode === 'number') settings.current_mode = settings.rgb_info_mode;
  }
  const { settings: _ignored, ...rest } = command;
  return mergeState(state, settings ? { ...rest, settings } : rest);
}

/** Collect an uploaded firmware image. */
function receiveImage(request: IncomingMessage, done: (image: Buffer) => void): void {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const image = Buffer.concat(chunks);
    process.stdout.write(`Received firmware: ${image.length} bytes, sha256 ${createHash('sha256').update(image).digest('hex')}\n`);
    done(image);
  });
}

/** Stands in for the web page a real device serves, so the in-app page view has something to show. */
function fakePage(title: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><h1>${title}</h1><button onclick="this.textContent='Clicked'">Test button</button><p><a href="/second">Second page</a> · <a href="https://example.com/">Outside link</a></p>`;
}

function start(device: FakeDevice): void {
  const server = createServer((request, response) => {
    // PopKnomi's update page: the file as the body, its type in a header; the new version shows after a restart.
    if (device.port === 18087 && request.method === 'POST' && request.url === '/ota') {
      return receiveImage(request, (image) => {
        if (request.headers['ota-type'] !== 'ota_fw' || image[0] !== 0xe9) return response.writeHead(400).end();
        device.state = mergeState(device.state, { settings: { fw_version: '01.00.00.01' } });
        response.writeHead(200).end('ok');
        setTimeout(() => sockets.clients.forEach((client) => client.terminate()), 500);
      });
    }
    return response.writeHead(200, { 'Content-Type': 'text/html' }).end(fakePage(`Simulated device on port ${device.port}`));
  });
  const sockets = new WebSocketServer({ server, path: '/ws' });
  sockets.on('connection', (client: WebSocket) => {
    client.send(JSON.stringify(device.state));
    client.on('message', (data) => {
      const command = parseMessage(data.toString());
      if (command) device.state = applyCommand(device.state, command);
    });
  });
  if (device.tick) {
    setInterval(() => {
      const update = device.tick!(device.state);
      device.state = mergeState(device.state, update);
      const frame = JSON.stringify(update);
      sockets.clients.forEach((client) => client.send(frame));
    }, 2000);
  }
  server.listen(device.port, '127.0.0.1', () => {
    process.stdout.write(`Simulated device on ws://127.0.0.1:${device.port}/ws\n`);
  });
}

devices.forEach(start);

/** Panda PWR: GET /update_ele_data, GET /get_state, POST /set with a form body. */
function startPwr(port: number): void {
  const ele: Record<string, number> = { power_state: 1, usb_state: 0, voltage: 230.4, current: 0.42, power: 96.7, ele: 3.21, countdown: 0, countdown_state: 0, auto_poweroff: 0 };
  setInterval(() => {
    if (ele.countdown_state === 1 && (ele.countdown ?? 0) > 0) ele.countdown = Math.max(0, (ele.countdown ?? 0) - 2);
    if (ele.countdown_state === 1 && ele.countdown === 0) Object.assign(ele, { power_state: 0, countdown_state: 0 });
    ele.power = ele.power_state === 1 ? Math.round((90 + Math.random() * 15) * 10) / 10 : 0;
    ele.ele = Math.round(((ele.ele ?? 0) + (ele.power ?? 0) / 1_800_000) * 10_000) / 10_000;
  }, 2000);
  const server = createServer((request, response) => {
    const json = (body: unknown) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (request.method === 'GET' && request.url === '/update_ele_data') return json({ ...ele, power_state: String(ele.power_state) });
    if (request.method === 'GET' && request.url === '/get_state') return json({ fw_version: 'V1.0.2', sta_ip: '127.0.0.1', ap_ssid: 'PandaPWR_SIMPWR', ap_password: '987654321' });
    if (request.method === 'POST' && request.url === '/set') {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        for (const [key, value] of new URLSearchParams(body)) {
          const n = Number(value);
          if (key === 'power') ele.power_state = n;
          if (key === 'usb') ele.usb_state = n;
          if (key === 'countdown_val') ele.countdown = n;
          if (key === 'countdown_ctl') ele.countdown_state = n;
          if (key === 'auto_poweroff') ele.auto_poweroff = n;
          if (key === 'reset_usage') ele.ele = 0;
        }
        response.writeHead(200).end('ok');
      });
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(port, '127.0.0.1', () => process.stdout.write(`Simulated Panda PWR on http://127.0.0.1:${port}
`));
}

/** Snapmaker U1 Moonraker: /server/info and /printer/objects/query. */
function startMoonraker(port: number): void {
  let progress = 0.12;
  let screenOn = false;
  setInterval(() => (progress = progress >= 1 ? 0 : Math.min(1, progress + 0.005)), 2000);
  const server = createServer((request, response) => {
    const json = (body: unknown) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (request.url === '/server/info') return json({ result: { klippy_state: 'ready', moonraker_version: 'v0.9.3' } });
    if (request.url === '/machine/system_info') return json({ result: { system_info: { product_info: { machine_type: 'Snapmaker U1' } } } });
    if (request.url === '/printer/info') return json({ result: { state: 'ready', software_version: '2.2.0-paxx12-simulated' } });
    // Paxx firmware's screen page: off until switched on at /firmware-config/, like the real one.
    const html = (body: string) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><meta name="viewport" content="width=device-width">${body}`);
    if (request.url === '/firmware-config/') return html('<h1>Firmware Config</h1><a href="/firmware-config/?screen=on">Enable Remote Screen</a>');
    if (request.url === '/firmware-config/?screen=on') {
      screenOn = true;
      return html('<h1>Remote Screen: Enabled</h1>');
    }
    if (request.url === '/screen/') return html('<body style="margin:0;background:#1a1a1a"><img src="snapshot" style="width:100%">');
    if (request.url === '/screen/snapshot') {
      if (!screenOn) return response.writeHead(502).end();
      return response
        .writeHead(200, { 'Content-Type': 'image/svg+xml' })
        .end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320"><rect width="480" height="320" fill="#264653"/><text x="240" y="165" fill="#fff" font-size="28" text-anchor="middle">Simulated U1 screen</text></svg>');
    }
    if (request.url?.startsWith('/printer/objects/query')) {
      const total = 240;
      return json({
        result: {
          status: {
            webhooks: { state: 'ready', state_message: 'Printer is ready' },
            print_stats: { state: 'printing', filename: 'benchy_4color.gcode', print_duration: Math.round(progress * 7200), info: { current_layer: Math.round(progress * total), total_layer: total } },
            display_status: { progress, message: null },
            heater_bed: { temperature: 59.8, target: 60 },
            extruder: { temperature: 219.6, target: 220 },
            extruder1: { temperature: 170.2, target: 170 },
            extruder2: { temperature: 31.0, target: 0 },
            extruder3: { temperature: 30.4, target: 0 },
          },
        },
      });
    }
    response.writeHead(404).end();
  });
  server.listen(port, '127.0.0.1', () => process.stdout.write(`Simulated Snapmaker U1 Moonraker on http://127.0.0.1:${port}
`));
}

function startTouchPage(port: number): void {
  const server = createServer((_request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Panda Touch</title><h1>Panda Touch</h1>'));
  server.listen(port, '127.0.0.1', () => process.stdout.write(`Simulated Panda Touch page on http://127.0.0.1:${port}
`));
}

/** A Panda Breath running DragonBreath firmware: GET /api/v2/info and /api/v2/state. */
function startDragonBreath(port: number): void {
  let firmware = 'v1.1.19';
  let drying = true;
  let restartingUntil = 0;
  const server = createServer((request, response) => {
    const json = (body: unknown) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    const about = { api_version: 2, device_id: 'dragonbreath-51a0b2', firmware };
    if (Date.now() < restartingUntil) return request.socket.destroy();
    // Like the real one: takes an application image, refuses while heating, and is away for a moment afterwards.
    if (request.method === 'POST' && request.url === '/api/v1/system/update') {
      return receiveImage(request, (image) => {
        if (drying) return response.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'heater_active', message: 'turn the heater off first' }));
        const version = /v\d+\.\d+\.\d+(?=\0)/.exec(image.subarray(0, 256).toString('latin1'))?.[0];
        if (!version || !request.headers['x-dragonbreath-auth']) return response.writeHead(400).end();
        firmware = version;
        response.once('finish', () => (restartingUntil = Date.now() + 5000));
        return json({ ok: true });
      });
    }
    if (request.url === '/stop') drying = false;
    if (request.url === '/api/v2/info') return json({ ...about, project: 'dragonbreath' });
    if (request.url === '/api/v2/state') {
      return json({
        ...about,
        mode: drying ? 'drying' : 'off',
        target: { requested_c: 55, effective_c: 55, maximum_c: 70 },
        heater: { output: drying },
        fan: { effective_percent: drying ? 60 : 0 },
        sensors: { chamber: { temperature_c: 48.3, status: 'ok' }, ptc: { temperature_c: 81.5, status: 'ok' } },
        drying: { active: drying, remaining_seconds: drying ? 5400 : 0 },
        safety: { fault_latched: false, inhibited: false, reason: null },
      });
    }
    if (request.url === '/' || request.url === '/stop') return response.writeHead(200, { 'Content-Type': 'text/html' }).end(`${fakePage('DragonBreath')}<p><a href="/stop">${drying ? 'Stop drying' : 'Drying stopped'}</a></p>`);
    response.writeHead(404).end();
  });
  server.listen(port, '127.0.0.1', () => process.stdout.write(`Simulated DragonBreath on http://127.0.0.1:${port}\n`));
}

startPwr(18084);
startMoonraker(18085);
startTouchPage(18088);
startDragonBreath(18089);
