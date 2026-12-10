/**
 * Publishes every device's readings to an MQTT broker with Home Assistant discovery, so they
 * show up in Home Assistant as sensors. Read-only on purpose: Home Assistant can't send
 * commands through here, so the bridge's command checks stay the only way in.
 */
import mqtt from 'mqtt';
import { HISTORY_METRICS, catalogEntry, type DeviceRegistry, type DeviceView } from '@panda-hub/core';

export interface HomeAssistantConfig {
  readonly url: string;
  readonly username?: string | null;
  readonly password?: string | null;
  /** Home Assistant's discovery prefix. */
  readonly discoveryPrefix?: string;
}

/** The part of an MQTT client this module uses; tests pass a fake. */
export interface PublishClient {
  publish(topic: string, payload: string, options: { retain: boolean; qos: 0 | 1 }): unknown;
  on(event: 'connect', listener: () => void): unknown;
  end(force?: boolean): unknown;
}

const STATE_EVERY_MS = 10_000;
const BASE = 'pandahub';

/** Ids end up in topics; keep them to characters MQTT and Home Assistant both accept. */
export function topicId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

/** Discovery messages for one device: its status plus one sensor per number it reports. */
export function discoveryMessages(device: DeviceView, prefix = 'homeassistant'): readonly { topic: string; payload: Record<string, unknown> }[] {
  const id = topicId(device.id);
  const stateTopic = `${BASE}/${id}/state`;
  const deviceInfo = {
    identifiers: [`pandahub_${id}`],
    name: device.name,
    manufacturer: device.kind === 'u1' ? 'Snapmaker' : 'BIQU',
    model: catalogEntry(device.kind).label,
  };
  const availability = { availability_topic: `${BASE}/${id}/availability`, payload_available: 'online', payload_not_available: 'offline' };
  const status = {
    topic: `${prefix}/sensor/pandahub_${id}_status/config`,
    payload: { name: 'Status', unique_id: `pandahub_${id}_status`, state_topic: stateTopic, value_template: '{{ value_json.status }}', device: deviceInfo, icon: 'mdi:lan-connect' },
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
  return [status, ...sensors];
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

export function startHomeAssistant(
  hub: DeviceRegistry,
  config: HomeAssistantConfig,
  log: (message: string) => void,
  connect: (config: HomeAssistantConfig) => PublishClient = defaultConnect,
): HomeAssistantBridge {
  const prefix = config.discoveryPrefix ?? 'homeassistant';
  const client = connect(config);
  let announced: ReadonlySet<string> = new Set();
  let lastSent: ReadonlyMap<string, number> = new Map();
  const publish = (topic: string, payload: unknown) => client.publish(topic, typeof payload === 'string' ? payload : JSON.stringify(payload), { retain: true, qos: 1 });

  const send = (device: DeviceView, force = false) => {
    const now = Date.now();
    const id = topicId(device.id);
    if (!announced.has(device.id)) {
      discoveryMessages(device, prefix).forEach(({ topic, payload }) => publish(topic, payload));
      announced = new Set(announced).add(device.id);
    }
    const last = lastSent.get(device.id);
    if (!force && last !== undefined && now - last < STATE_EVERY_MS) return;
    lastSent = new Map(lastSent).set(device.id, now);
    publish(`${BASE}/${id}/availability`, device.status === 'open' ? 'online' : 'offline');
    publish(`${BASE}/${id}/state`, stateMessage(device));
  };

  client.on('connect', () => {
    log(`Publishing to Home Assistant through ${config.url.replace(/\/\/[^@]*@/, '//')}`);
    announced = new Set();
    hub.list().forEach((device) => send(device, true));
  });
  const unsubscribe = hub.onChange((device) => send(device));
  // A forgotten device shows as unavailable in Home Assistant; delete it there if it's gone for good.
  const unsubscribeRemove = hub.onRemove((id) => {
    publish(`${BASE}/${topicId(id)}/availability`, 'offline');
    announced = new Set([...announced].filter((item) => item !== id));
  });

  return {
    stop() {
      unsubscribe();
      unsubscribeRemove();
      client.end(true);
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
  }) as unknown as PublishClient;
}
