import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceRegistry, readDevice, type Command, type DeviceView } from '@panda-hub/core';
import { BRIDGE_AVAILABILITY, discoveryMessages, parseCommand, startHomeAssistant, stateMessage, topicId, type PublishClient } from '../src/homeassistant.js';
import { loadConfig } from '../src/config.js';

const breath: DeviceView = {
  id: 'a1b2c3d4e5f6', host: '192.168.1.40', kind: 'breath', name: 'Shop · Panda Breath', status: 'open', error: null, lastMessageAt: 1,
  raw: {}, state: readDevice('breath', { settings: { cal_warehouse_temp: 31.5, work_on: true } }),
};

/** A fake broker client that records what is published and lets the test fire events. */
function fakeClient() {
  const published: { topic: string; payload: string }[] = [];
  const subscribed: string[] = [];
  let onConnect: () => void = () => undefined;
  let onMessage: (topic: string, payload: string) => void = () => undefined;
  const client: PublishClient = {
    publish: (topic, payload) => published.push({ topic, payload }),
    on: ((event: string, listener: (...args: never[]) => void) => {
      if (event === 'connect') onConnect = listener as () => void;
      if (event === 'message') onMessage = listener as (topic: string, payload: string) => void;
    }) as PublishClient['on'],
    subscribe: (topic) => subscribed.push(topic),
    end: () => undefined,
  };
  return { client, published, subscribed, connect: () => onConnect(), message: (topic: string, payload: string) => onMessage(topic, payload) };
}

/** A registry with fixed devices, a way to push changes, and a record of commands. */
function fakeHub(devices: DeviceView[]) {
  const sent: { id: string; commands: readonly Command[] }[] = [];
  let listener: (device: DeviceView) => void = () => undefined;
  const hub = {
    list: () => devices,
    get: (id: string) => {
      const found = devices.find((device) => device.id === id);
      if (!found) throw new Error('missing');
      return found;
    },
    send: async (id: string, commands: readonly Command[]) => {
      sent.push({ id, commands });
    },
    onChange: (next: (device: DeviceView) => void) => {
      listener = next;
      return () => undefined;
    },
    onRemove: () => () => undefined,
  } as unknown as DeviceRegistry;
  return { hub, sent, change: (device: DeviceView) => listener(device) };
}

describe('Home Assistant publishing', () => {
  afterEach(() => vi.useRealTimers());

  it('describes each reading as a sensor and sends the state as JSON', () => {
    const messages = discoveryMessages(breath);
    expect(messages.map((m) => m.topic)).toEqual([
      'homeassistant/sensor/pandahub_a1b2c3d4e5f6_status/config',
      'homeassistant/sensor/pandahub_a1b2c3d4e5f6_chamber/config',
      'homeassistant/sensor/pandahub_a1b2c3d4e5f6_heater/config',
      'homeassistant/switch/pandahub_a1b2c3d4e5f6_on/config',
    ]);
    expect(messages[1]?.payload).toMatchObject({ unit_of_measurement: '°C', device_class: 'temperature', state_topic: 'pandahub/a1b2c3d4e5f6/state', availability_mode: 'all' });
    // Without control the switch topic is cleared, so Home Assistant drops any old switch.
    expect(messages[3]?.payload).toBe('');
    expect(discoveryMessages(breath, 'homeassistant', true)[3]?.payload).toMatchObject({ command_topic: 'pandahub/a1b2c3d4e5f6/on/set' });
    expect(stateMessage(breath)).toMatchObject({ status: 'online', chamber: 31.5, on: true });
    expect(topicId('host-192.168.1.50:7125')).toBe('host-192_168_1_50_7125');
  });

  it('announces the bridge, stays read-only unless control is on', () => {
    const fake = fakeClient();
    const { hub } = fakeHub([breath]);
    const ha = startHomeAssistant(hub, { url: 'mqtt://ha.local' }, () => undefined, () => fake.client);
    fake.connect();
    expect(fake.published[0]).toEqual({ topic: BRIDGE_AVAILABILITY, payload: 'online' });
    expect(fake.subscribed).toEqual([]);
    ha.stop();
    expect(fake.published.at(-1)).toEqual({ topic: BRIDGE_AVAILABILITY, payload: 'offline' });
  });

  it('sends a change that came too soon once the wait is over, and re-announces a renamed device', async () => {
    vi.useFakeTimers();
    const fake = fakeClient();
    const devices = [breath];
    const { hub, change } = fakeHub(devices);
    startHomeAssistant(hub, { url: 'mqtt://ha.local' }, () => undefined, () => fake.client);
    fake.connect();
    const states = () => fake.published.filter((m) => m.topic === 'pandahub/a1b2c3d4e5f6/state');
    expect(states()).toHaveLength(1);
    const off = { ...breath, state: readDevice('breath', { settings: { work_on: false } }) };
    devices[0] = off;
    change(off);
    expect(states()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(states()).toHaveLength(2);
    expect(JSON.parse(states()[1]?.payload ?? '{}')).toMatchObject({ on: false });
    const before = fake.published.length;
    change({ ...off, name: 'Garage Breath' });
    expect(fake.published.slice(before).some((m) => m.topic.endsWith('_status/config') && m.payload.includes('Garage Breath'))).toBe(true);
  });

  it('switches a Breath from Home Assistant only when control is on, and ignores anything else', async () => {
    const fake = fakeClient();
    const { hub, sent } = fakeHub([breath]);
    startHomeAssistant(hub, { url: 'mqtt://ha.local', control: true }, () => undefined, () => fake.client);
    fake.connect();
    expect(fake.subscribed).toEqual(['pandahub/+/+/set']);
    fake.message('pandahub/a1b2c3d4e5f6/on/set', 'OFF');
    fake.message('pandahub/a1b2c3d4e5f6/power/set', 'OFF');
    fake.message('pandahub/a1b2c3d4e5f6/on/set', 'MAYBE');
    fake.message('pandahub/unknown/on/set', 'ON');
    await Promise.resolve();
    expect(sent).toEqual([{ id: 'a1b2c3d4e5f6', commands: [{ settings: { work_on: false } }] }]);
    expect(parseCommand(hub, 'pandahub/a1b2c3d4e5f6/on/set', 'ON')?.on).toBe(true);
  });

  it('reads the broker settings and refuses a malformed address', () => {
    const config = loadConfig([], { PANDA_HUB_MQTT_URL: 'mqtt://ha.local:1883', PANDA_HUB_MQTT_USER: 'panda', PANDA_HUB_MQTT_PASSWORD: 'secret' }, '/tmp');
    expect(config.homeAssistant).toEqual({ url: 'mqtt://ha.local:1883', username: 'panda', password: 'secret', control: false });
    expect(loadConfig([], { PANDA_HUB_MQTT_URL: 'mqtt://ha.local', PANDA_HUB_MQTT_CONTROL: 'true' }, '/tmp').homeAssistant?.control).toBe(true);
    expect(loadConfig([], {}, '/tmp').homeAssistant).toBeNull();
    expect(() => loadConfig([], { PANDA_HUB_MQTT_URL: 'http://ha.local' }, '/tmp')).toThrow(/mqtt:\/\//);
  });

  it('refuses the example token from the sample compose file', () => {
    expect(() => loadConfig(['--host', '0.0.0.0'], { PANDA_HUB_TOKEN: 'change-me-to-a-long-random-secret' }, '/tmp')).toThrow(/example value/);
    expect(loadConfig(['--host', '0.0.0.0'], { PANDA_HUB_TOKEN: 'k3J9xQ2mV8pL4wR7tY1z' }, '/tmp').token).toBe('k3J9xQ2mV8pL4wR7tY1z');
  });
});
