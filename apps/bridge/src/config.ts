import path from 'node:path';

export interface BridgeConfig {
  readonly host: string;
  readonly port: number;
  /** Required when listening on anything other than loopback: the bridge can switch heaters on. */
  readonly token: string | null;
  readonly dataDir: string;
  /** Folder holding the exported web app (apps/app/dist). Served at / when present. */
  readonly webDir: string | null;
  /** This build's version, e.g. "0.4.0"; used to tell whether a newer release exists. */
  readonly version?: string | null;
  /** Ask GitHub now and then whether a newer release exists. Off unless set. */
  readonly updateCheck?: boolean;
  /** Publish readings to Home Assistant through this MQTT broker. */
  readonly homeAssistant?: { readonly url: string; readonly username: string | null; readonly password: string | null; readonly control: boolean } | null;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  if (index !== -1) return args[index + 1];
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  return inline?.slice(name.length + 3);
}

export function loadConfig(args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): BridgeConfig {
  const host = readFlag(args, 'host') ?? env.PANDA_HUB_HOST ?? '127.0.0.1';
  const portText = readFlag(args, 'port') ?? env.PANDA_HUB_PORT ?? '8787';
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Port must be a number from 1 to 65535 (got "${portText}")`);
  }
  const token = (readFlag(args, 'token') ?? env.PANDA_HUB_TOKEN ?? '').trim() || null;
  if (!isLoopback(host) && token === null) {
    throw new Error(
      `Listening on ${host} lets other devices on your network control heaters. ` +
        'Set PANDA_HUB_TOKEN (or --token) to a long random secret first.',
    );
  }
  if (token !== null && /change-?me|your[-_]?token|placeholder|example/i.test(token)) {
    // The sample docker-compose.yml once shipped one of these; anyone could read it on GitHub.
    throw new Error('PANDA_HUB_TOKEN is still the example value. Set it to your own long random secret.');
  }
  if (token !== null && token.length < 16) {
    throw new Error('PANDA_HUB_TOKEN must be at least 16 characters');
  }
  if (token !== null && !/^[A-Za-z0-9._~-]+$/.test(token)) {
    // The web app sends the token as a WebSocket subprotocol, which allows only these characters.
    throw new Error('PANDA_HUB_TOKEN may use only letters, digits and . _ ~ -');
  }
  const dataDir = path.resolve(cwd, readFlag(args, 'data') ?? env.PANDA_HUB_DATA ?? 'data');
  const web = readFlag(args, 'web') ?? env.PANDA_HUB_WEB;
  const updateEnv = (env.PANDA_HUB_UPDATE_CHECK ?? '').trim().toLowerCase();
  const updateCheck = !args.includes('--no-update-check') && updateEnv !== '0' && updateEnv !== 'false' && updateEnv !== 'off';
  const mqttUrl = (readFlag(args, 'mqtt') ?? env.PANDA_HUB_MQTT_URL ?? '').trim();
  if (mqttUrl && !/^mqtts?:\/\/[^\s/]+(:\d+)?\/?$/i.test(mqttUrl)) {
    throw new Error(`PANDA_HUB_MQTT_URL should look like mqtt://homeassistant.local:1883 (got "${mqttUrl}")`);
  }
  const homeAssistant = mqttUrl
    ? {
        url: mqttUrl,
        username: env.PANDA_HUB_MQTT_USER?.trim() || null,
        password: env.PANDA_HUB_MQTT_PASSWORD || null,
        // Home Assistant switches for Panda PWR and Breath; off unless asked for.
        control: args.includes('--mqtt-control') || ['1', 'true', 'on', 'yes'].includes((env.PANDA_HUB_MQTT_CONTROL ?? '').trim().toLowerCase()),
      }
    : null;
  return { host, port, token, dataDir, webDir: web ? path.resolve(cwd, web) : null, updateCheck, homeAssistant };
}
