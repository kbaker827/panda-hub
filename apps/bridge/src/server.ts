import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { BridgeConfig } from './config.js';
import { AlertSettingsError, AutomationError, CommandError, FirmwareError, FirmwareManager, NotFoundError, OfflineError, ReadOnlyError, type DeviceRegistry } from '@panda-hub/core';
import type { BridgeServices } from './services.js';
import { UpdateChecker } from './updates.js';

import { ValidationError, assertLocalHost, parseCommands, parseHost, parseLabel, type PortPolicy, type Resolver } from './validate.js';

const MAX_BODY_BYTES = 16 * 1024;
const WS_PROTOCOL = 'panda-hub';
const MAX_WS_PAYLOAD_BYTES = 4 * 1024;
const WS_PING_MS = 30_000;
/** Reported when the caller didn't say which version is running. */
const FALLBACK_VERSION = '0.6.2';

// frame-src http: lets the app show each device's own web page; devices can be at any home address and have no HTTPS.
const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' ws: wss:; frame-src http:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function isLoopbackHostHeader(value: string | undefined): boolean {
  if (!value) return false;
  const host = value.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHostHeader(new URL(origin).host);
  } catch {
    return false;
  }
}

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Without a token the bridge trusts only this computer. Checking Host and Origin stops
 * other websites (and DNS-rebinding tricks) from reaching it through the browser.
 */
function authorize(request: IncomingMessage, config: BridgeConfig, wsToken?: string): void {
  if (config.token === null) {
    const origin = request.headers.origin;
    if (!isLoopbackHostHeader(request.headers.host) || (origin && !isLoopbackOrigin(origin))) {
      throw new HttpError(403, 'Only this computer may use the bridge');
    }
    return;
  }
  const header = request.headers.authorization ?? '';
  const given = wsToken ?? (header.startsWith('Bearer ') ? header.slice(7) : '');
  if (!sameSecret(given, config.token)) throw new HttpError(401, 'Missing or wrong token');
}

function corsHeaders(request: IncomingMessage, config: BridgeConfig): Record<string, string> {
  const origin = request.headers.origin;
  if (!origin) return {};
  if (config.token === null && !isLoopbackOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    Vary: 'Origin',
  };
}

function send(response: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const headers = { ...SECURITY_HEADERS, ...extra, 'Cache-Control': 'no-store' };
  if (body === undefined) {
    response.writeHead(status, headers).end();
    return;
  }
  response.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
    throw new HttpError(415, 'Send JSON with Content-Type: application/json');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body is too large');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON');
  }
}

async function serveStatic(webDir: string, urlPath: string, response: ServerResponse): Promise<boolean> {
  const root = path.resolve(webDir);
  const requested = path.resolve(root, `.${decodeURIComponent(urlPath)}`);
  if (requested !== root && !requested.startsWith(root + path.sep)) return false;
  let file = requested;
  try {
    if (!(await stat(file)).isFile()) file = path.join(root, 'index.html');
  } catch {
    file = path.join(root, 'index.html');
  }
  try {
    const body = await readFile(file);
    const type = CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    response.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(body);
    return true;
  } catch {
    return false;
  }
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
  hub: DeviceRegistry,
  config: BridgeConfig,
  resolve: Resolver | undefined,
  allowPort: PortPolicy | undefined,
  updates: UpdateChecker,
  services: BridgeServices | undefined,
  appUpdates: AppUpdates | undefined,
  firmware: FirmwareManager,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://bridge.local');
  const cors = corsHeaders(request, config);
  const method = request.method ?? 'GET';

  if (method === 'OPTIONS') return send(response, 204, undefined, cors);

  if (!url.pathname.startsWith('/api/')) {
    if (method === 'GET' && config.webDir && (await serveStatic(config.webDir, url.pathname, response))) return;
    throw new HttpError(404, 'Not found');
  }

  authorize(request, config);
  const parts = url.pathname.split('/').filter(Boolean).slice(1);

  if (method === 'GET' && parts.length === 1 && parts[0] === 'health') {
    return send(response, 200, { ok: true, version: config.version ?? FALLBACK_VERSION }, cors);
  }
  if (method === 'GET' && parts.length === 1 && parts[0] === 'update') {
    const update = await updates.check(url.searchParams.get('refresh') === '1');
    const app = appUpdates ? { selfUpdating: true, readyToInstall: appUpdates.readyToInstall() } : {};
    return send(response, 200, { update: { ...update, ...app } }, cors);
  }
  if (method === 'POST' && parts.length === 2 && parts[0] === 'update' && parts[1] === 'install') {
    if (!appUpdates) throw new HttpError(404, 'This copy of Panda Hub does not update itself');
    if (!appUpdates.readyToInstall()) throw new HttpError(409, 'No update has been downloaded yet');
    send(response, 202, { ok: true }, cors);
    // Answer first: installing quits the app, and this bridge with it.
    setTimeout(() => appUpdates.install(), 500);
    return;
  }
  if (services && parts.length === 1 && parts[0] === 'alert-settings') {
    if (method === 'GET') return send(response, 200, { settings: services.alertSettings() }, cors);
    if (method === 'PUT') {
      const body = await readJson(request);
      const value = typeof body === 'object' && body !== null ? (body as { settings?: unknown }).settings : undefined;
      return send(response, 200, { settings: await services.saveAlertSettings(value) }, cors);
    }
  }
  if (services && parts.length === 1 && parts[0] === 'alerts' && method === 'GET') {
    return send(response, 200, { alerts: services.recentAlerts() }, cors);
  }
  if (services && parts.length === 1 && parts[0] === 'automations') {
    if (method === 'GET') return send(response, 200, { automations: services.automations() }, cors);
    if (method === 'PUT') {
      const body = await readJson(request);
      const list = typeof body === 'object' && body !== null ? (body as { automations?: unknown }).automations : undefined;
      return send(response, 200, { automations: await services.saveAutomations(list) }, cors);
    }
  }
  if (parts[0] === 'scan' && parts.length === 1 && method === 'POST') {
    return send(response, 200, { devices: await hub.scan() }, cors);
  }
  if (parts[0] !== 'devices') throw new HttpError(404, 'Not found');

  if (parts.length === 1) {
    if (method === 'GET') return send(response, 200, { devices: hub.list() }, cors);
    if (method === 'POST') {
      const host = await assertLocalHost(parseHost(await readJson(request)), resolve, allowPort);
      return send(response, 201, { device: await hub.add(host) }, cors);
    }
  }
  const id = decodeURIComponent(parts[1] ?? '');
  if (parts.length === 2) {
    if (method === 'GET') return send(response, 200, { device: hub.get(id) }, cors);
    if (method === 'PATCH') {
      return send(response, 200, { device: await hub.rename(id, parseLabel(await readJson(request))) }, cors);
    }
    if (method === 'DELETE') {
      await hub.remove(id);
      return send(response, 204, undefined, cors);
    }
  }
  if (services && parts.length === 3 && parts[2] === 'history' && method === 'GET') {
    hub.get(id);
    return send(response, 200, { history: services.history.get(id) }, cors);
  }
  if (parts.length === 3 && parts[2] === 'firmware') {
    if (method === 'GET') return send(response, 200, { firmware: await firmware.status(id, url.searchParams.get('refresh') === '1') }, cors);
    if (method === 'POST') {
      const body = await readJson(request);
      const version = typeof body === 'object' && body !== null ? (body as { version?: unknown }).version : undefined;
      if (typeof version !== 'string') throw new HttpError(400, 'Say which version to install');
      return send(response, 202, { firmware: await firmware.install(id, version) }, cors);
    }
  }
  if (parts.length === 3 && parts[2] === 'commands' && method === 'POST') {
    const commands = parseCommands(await readJson(request), hub.get(id).kind);
    await hub.send(id, commands);
    return send(response, 202, { ok: true }, cors);
  }
  throw new HttpError(405, 'Method not allowed');
}

function statusFor(error: unknown): number {
  if (error instanceof HttpError) return error.status;
  if (error instanceof NotFoundError) return 404;
  if (error instanceof OfflineError) return 409;
  if (error instanceof FirmwareError) return 409;
  if (error instanceof ReadOnlyError) return 422;
  if (error instanceof CommandError) return 502;
  if (error instanceof AutomationError) return 400;
  if (error instanceof AlertSettingsError) return 400;
  if (error instanceof ValidationError) return 400;
  if (error instanceof RangeError) return 400;
  if (error instanceof Error && /not a valid host|out of range/.test(error.message)) return 400;
  if (error instanceof URIError) return 400;
  return 500;
}

export interface BridgeServer {
  readonly server: Server;
  close(): Promise<void>;
}

export interface BridgeServerOptions {
  /** Name lookup for added devices; tests pass a fake. */
  readonly resolve?: Resolver;
  /** Which ports added devices may use. Tests widen it for their fake devices. */
  readonly allowPort?: PortPolicy;
  /** Release checks; tests pass one with a fake GitHub. */
  readonly updates?: UpdateChecker;
  /** Device firmware updates; tests pass one with a fake GitHub. */
  readonly firmware?: FirmwareManager;
  /** History, alerts and automations. Without them those endpoints answer 404. */
  readonly services?: BridgeServices;
  /** Set by the desktop app when it updates itself, so the web app can offer "Restart to update". */
  readonly appUpdates?: AppUpdates;
}

export interface AppUpdates {
  readyToInstall(): boolean;
  /** Quit, install the downloaded update and start again. */
  install(): void;
}

export function createBridgeServer(
  hub: DeviceRegistry,
  config: BridgeConfig,
  log: (message: string) => void,
  options: BridgeServerOptions = {},
): BridgeServer {
  const updates = options.updates ?? new UpdateChecker(config.version ?? null, { enabled: config.updateCheck ?? false });
  const firmware =
    options.firmware ?? new FirmwareManager({ fetch: (url, init) => fetch(url, init), device: (id) => hub.get(id), enabled: config.updateCheck ?? false });
  const server = createServer((request, response) => {
    route(request, response, hub, config, options.resolve, options.allowPort, updates, options.services, options.appUpdates, firmware).catch((error: unknown) => {
      const status = statusFor(error);
      if (status === 500) log(`Request ${request.method} ${request.url} failed: ${String(error)}`);
      const message = status === 500 ? 'Something went wrong in the bridge' : (error as Error).message;
      if (!response.headersSent) send(response, status, { error: message }, corsHeaders(request, config));
    });
  });

  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
    handleProtocols: (protocols) => (protocols.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
  });

  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    const url = new URL(request.url ?? '/', 'http://bridge.local');
    const offered = (request.headers['sec-websocket-protocol'] ?? '').split(',').map((item) => item.trim());
    const token = offered.find((item) => item !== WS_PROTOCOL && item !== '');
    try {
      if (url.pathname !== '/api/events') throw new HttpError(404, 'Not found');
      authorize(request, config, config.token === null ? undefined : (token ?? ''));
    } catch (error) {
      const status = statusFor(error);
      socket.end(`HTTP/1.1 ${status} ${status === 404 ? 'Not Found' : 'Forbidden'}\r\nConnection: close\r\n\r\n`);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit('connection', client));
  });

  // The web app only listens. An error on one client (bad frame, too large) closes that client, never the bridge.
  const alive = new WeakSet<WebSocket>();
  sockets.on('connection', (client: WebSocket) => {
    alive.add(client);
    client.on('pong', () => alive.add(client));
    client.on('error', () => client.terminate());
    client.send(JSON.stringify({ type: 'devices', devices: hub.list() }));
  });
  const heartbeat = setInterval(() => {
    sockets.clients.forEach((client) => {
      if (!alive.has(client)) {
        client.terminate();
        return;
      }
      alive.delete(client);
      client.ping();
    });
  }, WS_PING_MS);
  heartbeat.unref();

  const unsubscribe = hub.onChange((device) => {
    const frame = JSON.stringify({ type: 'device', device });
    sockets.clients.forEach((client) => {
      if (client.readyState === client.OPEN) client.send(frame);
    });
  });

  // Tell every open page when a device is forgotten, so none of them keeps showing it.
  const unsubscribeRemove = hub.onRemove((id) => {
    const frame = JSON.stringify({ type: 'removed', id });
    sockets.clients.forEach((client) => {
      if (client.readyState === client.OPEN) client.send(frame);
    });
  });

  // Alerts go to every open page too, so the web app can show them.
  const unsubscribeAlerts =
    options.services?.alerts.onAlert((alert) => {
      // notify: whether the page should pop it up, under the saved notification settings.
      const frame = JSON.stringify({ type: 'alert', alert, notify: options.services?.notifies(alert) ?? true });
      sockets.clients.forEach((client) => {
        if (client.readyState === client.OPEN) client.send(frame);
      });
    }) ?? (() => undefined);

  return {
    server,
    close: () =>
      new Promise((resolve) => {
        unsubscribe();
        unsubscribeRemove();
        unsubscribeAlerts();
        clearInterval(heartbeat);
        sockets.clients.forEach((client) => client.terminate());
        sockets.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
