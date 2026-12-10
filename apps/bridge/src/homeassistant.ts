/**
 * Publishes every device's readings to an MQTT broker with Home Assistant discovery, so they
 * show up in Home Assistant as sensors. Read-only unless PANDA_HUB_MQTT_CONTROL is set: then
 * Home Assistant also gets on/off switches for each Panda PWR and Panda Breath, and nothing else.
 * Commands from Home Assistant go through the same registry as the app's, so an offline device
 * refuses them instead of queueing them.
 */
import mqtt from 'mqtt';
import { HISTORY_METRICS, breathCommands, catalogEntry, pwrCommands, type DeviceRegistry, type DeviceView } from '@panda-hub/core';

export interface HomeAssistantConfig {
  readonly url: string;
  readonly username?: string | null;
  readonly password?: string | null;
  /** Home Assistant's discovery prefix. */
  readonly discoveryPrefix?: string;
  /** Offer on/off switches for Panda PWR and Panda Breath. Off unless asked for. */
  readonly control?: boolean;
}

/** The part of an MQTT client this module uses; tests pass a fake. */
export interface PublishClient {
  publish(topic: string, payload: string, options: { retain: boolean; qos: 0 | 1 }): unknown;
  on(event: 'connect', listener: () => void): unknown;
  on(event: 'message', listener: (topic: string, payload: Buffer | string) => void): unknown;
  subscribe?(topic: string, options: { qos: 0 | 1 }): unknown;
  end(force?: boolean): unknown;
}

const STATE_EVERY_MS = 10_000;
const BASE = 'pandahub';
/** Retained by the broker; it switches to "offline" by itself if the bridge disappears. */
export const BRIDGE_AVAILABILITY = `${BASE}/bridge/availability`;
const COMMAND_TOPICS = `${BASE}/+/+/set`;

/** Ids end up in topics; keep them to characters MQTT and Home Assistant both accept. */
export function topicId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

/** The switch each controllable kind gets: which state field it shows and the command it sends. */
const SWITCHES = {
  pwr: { field: 'power', name: 'Power', state: 'power_on', icon: 'mdi:power-socket', commands: (on: boolean) => pwrCommands.power(on) },
  breath: { field: 'on', name: 'Heater', state: 'on', icon: 'mdi:radiator', commands: (on: boolean) => breathCommands.power(on) },
} as const;

type SwitchKind = keyof typeof SWITCHES;

function switchFor(kind: string): (typeof SWITCHES)[SwitchKind] | null {
  return kind in SWITCHES ? SWITCHES[kind as SwitchKind] : null;
}

/** Discovery messages for one device: its status, one sensor per number it reports, and a switch when control is on. */
export function discoveryMessages(
  device: DeviceView,
  prefix = 'homeassistant',
  control = false,
): readonly { topic: string; payload: Record<string, unknown> | '' }[] {
  const id = topicId(device.id);
  const stateTopic = `${BASE}/${id}/state`;
  const deviceInfo = {
    identifiers: [`pandahub_${id}`],
    name: device.name,
    manufacturer: device.kind === 'u1' ? 'Snapmaker' : 'BIQU',
    model: catalogEntry(device.kind).label,
  };
  // A reading is only trusted while both the device and the bridge are online.
  const availability = {
    availability: [{ topic: `${BASE}/${id}/availability` }, { topic: BRIDGE_AVAILABILITY }],
    availability_mode: 'all',
    payload_available: 'online',
    payload_not_available: 'offline',
  };
  const status = {
    topic: `${prefix}/sensor/pandahub_${id}_status/config`,
    payload: {
      name: 'Status',
      unique_id: `pandahub_${id}_status`,
      state_topic: stateTopic,
      value_template: '{{ value_json.status }}',
      device: deviceInfo,
      icon: 'mdi:lan-connect',
      availability_topic: BRIDGE_AVAILABILITY,
    },
  };
  const sensors = (HISTORY_METRICS[device.state.kind] ?? []).map((metric) => ({
    topic: `${prefix}/sensor/pandahub_${id}_${metric.metric}/config`,
    payload: {
      name: metric.label,
      unique_id: `pandahub_${id}_${metric.metric}`,
      state_topic: stateTopic,
      value_template: `{{ value_json.${metric.metric} }}`,
      unit_of_measurement: metric.unit || undefined,
      device_class: metric.unit === '°C' ? 'temperature' : metric.unit === 'W' ? 'power' : metric.metric === 'pm25' ? 'pm25' : metric.metric === 'aqi' ? 'aqi' : undefined,
      state_class: 'measurement',
      device: deviceInfo,
      ...availability,
    },
  }));
  const kind = switchFor(device.kind);
  const switches = kind
    ? [
        {
          topic: `${prefix}/switch/pandahub_${id}_${kind.field}/config`,
          // An empty retained message removes a switch Home Assistant learned while control was on.
          payload: control
            ? {
                name: kind.name,
                unique_id: `pandahub_${id}_${kind.field}`,
                state_topic: stateTopic,
                value_template: `{{ 'ON' if value_json.${kind.state} else 'OFF' }}`,
                command_topic: `${BASE}/${id}/${kind.field}/set`,
                payload_on: 'ON',
                payload_off: 'OFF',
                icon: kind.icon,
                device: deviceInfo,
                ...availability,
              }
            : ('' as const),
        },
      ]
    : [];
  return [status, ...sensors, ...switches];
}

/** The state message: connection status and every reading, null where the device didn't say. */
export function stateMessage(device: DeviceView): Record<string, unknown> {
  const readings = Object.fromEntries((HISTORY_METRICS[device.state.kind] ?? []).map((metric) => [metric.metric, metric.read(device.state)]));
  const extra: Record<string, unknown> =
    device.state.kind === 'u1'
      ? { print_state: device.state.printState, progress: device.state.progress === null ? null : Math.round(device.state.progress * 100) }
      : device.state.kind === 'breath'
        ? { on: device.state.on, drying: device.state.drying.running }
        : device.state.kind === 'pwr'
          ? { power_on: device.state.powerOn, energy_kwh: device.state.energyKwh }
          : {};
  return { status: device.status === 'open' ? 'online' : 'offline', ...readings, ...extra };
}

export interface HomeAssistantBridge {
  stop(): void;
}

/** Turns a command message into a device and an on/off, or null for anything else. */
export function parseCommand(hub: Pick<DeviceRegistry, 'list'>, topic: string, payload: string): { device: DeviceView; on: boolean } | null {
  const match = /^pandahub\/([a-z0-9_-]+)\/([a-z]+)\/set$/.exec(topic);
  if (!match || (payload !== 'ON' && payload !== 'OFF')) return null;
  const device = hub.list().find((candidate) => topicId(candidate.id) === match[1]);
  if (!device || switchFor(device.kind)?.field !== match[2]) return null;
  return { device, on: payload === 'ON' };
}

export function startHomeAssistant(
  hub: DeviceRegistry,
  config: HomeAssistantConfig,
  log: (message: string) => void,
  connect: (config: HomeAssistantConfig) => PublishClient = defaultConnect,
): HomeAssistantBridge {
  const prefix = config.discoveryPrefix ?? 'homeassistant';
  const control = config.control === true;
  const client = connect(config);
  /** The name each device was announced with; a rename announces it again. */
  let announced: ReadonlyMap<string, string> = new Map();
  let lastSent: ReadonlyMap<string, number> = new Map();
  /** A change that came too soon after the last one is sent once the wait is over, not dropped. */
  let trailing: ReadonlyMap<string, ReturnType<typeof setTimeout>> = new Map();
  const publish = (topic: string, payload: unknown) => client.publish(topic, typeof payload === 'string' ? payload : JSON.stringify(payload), { retain: true, qos: 1 });

  const clearTrailing = (id: string) => {
    const timer = trailing.get(id);
    if (!timer) return;
    clearTimeout(timer);
    const next = new Map(trailing);
    next.delete(id);
    trailing = next;
  };

  const send = (device: DeviceView, force = false) => {
    const now = Date.now();
    const id = topicId(device.id);
    if (announced.get(device.id) !== device.name) {
      discoveryMessages(device, prefix, control).forEach(({ topic, payload }) => publish(topic, payload));
      announced = new Map(announced).set(device.id, device.name);
    }
    const last = lastSent.get(device.id);
    if (!force && last !== undefined && now - last < STATE_EVERY_MS) {
      if (!trailing.has(device.id)) {
        const timer = setTimeout(() => {
          const next = new Map(trailing);
          next.delete(device.id);
          trailing = next;
          try {
            send(hub.get(device.id), true);
          } catch {
            // Forgotten meanwhile.
          }
        }, STATE_EVERY_MS - (now - last));
        timer.unref?.();
        trailing = new Map(trailing).set(device.id, timer);
      }
      return;
    }
    clearTrailing(device.id);
    lastSent = new Map(lastSent).set(device.id, now);
    publish(`${BASE}/${id}/availability`, device.status === 'open' ? 'online' : 'offline');
    publish(`${BASE}/${id}/state`, stateMessage(device));
  };

  client.on('connect', () => {
    log(`Publishing to Home Assistant through ${config.url.replace(/\/\/[^@]*@/, '//')}${control ? ', with on/off switches' : ''}`);
    publish(BRIDGE_AVAILABILITY, 'online');
    announced = new Map();
    hub.list().forEach((device) => send(device, true));
    if (control) client.subscribe?.(COMMAND_TOPICS, { qos: 1 });
  });
  if (control) {
    client.on('message', (topic, payload) => {
      const command = parseCommand(hub, topic, String(payload));
      if (!command) return;
      const kind = switchFor(command.device.kind);
      if (!kind) return;
      hub.send(command.device.id, kind.commands(command.on)).then(
        () => log(`Home Assistant switched ${command.device.name} ${command.on ? 'on' : 'off'}`),
        (error: unknown) => log(`Home Assistant couldn't switch ${command.device.name}: ${error instanceof Error ? error.message : String(error)}`),
      );
    });
  }
  const unsubscribe = hub.onChange((device) => send(device));
  // A forgotten device shows as unavailable in Home Assistant; delete it there if it's gone for good.
  const unsubscribeRemove = hub.onRemove((id) => {
    clearTrailing(id);
    publish(`${BASE}/${topicId(id)}/availability`, 'offline');
    const next = new Map(announced);
    next.delete(id);
    announced = next;
  });

  return {
    stop() {
      unsubscribe();
      unsubscribeRemove();
      trailing.forEach((timer) => clearTimeout(timer));
      trailing = new Map();
      // Say goodbye properly; the broker's last-will message covers a crash.
      publish(BRIDGE_AVAILABILITY, 'offline');
      client.end(false);
    },
  };
}

function defaultConnect(config: HomeAssistantConfig): PublishClient {
  return mqtt.connect(config.url, {
    username: config.username ?? undefined,
    password: config.password ?? undefined,
    reconnectPeriod: 10_000,
    connectTimeout: 10_000,
    clientId: `panda-hub-bridge-${Math.random().toString(16).slice(2, 10)}`,
    will: { topic: BRIDGE_AVAILABILITY, payload: Buffer.from('offline'), retain: true, qos: 1 },
  }) as unknown as PublishClient;
}
