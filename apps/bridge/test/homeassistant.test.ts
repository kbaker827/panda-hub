import { describe, expect, it } from 'vitest';
import { DeviceRegistry, readDevice, type DeviceView } from '@panda-hub/core';
import { discoveryMessages, startHomeAssistant, stateMessage, topicId, type PublishClient } from '../src/homeassistant.js';
import { loadConfig } from '../src/config.js';

const breath: DeviceView = {
  id: 'a1b2c3d4e5f6', host: '192.168.1.40', kind: 'breath', name: 'Shop · Panda Breath', status: 'open', error: null, lastMessageAt: 1,
  raw: {}, state: readDevice('breath', { settings: { cal_warehouse_temp: 31.5, work_on: true } }),
};

describe('Home Assistant publishing', () => {
  it('describes each reading as a sensor and sends the state as JSON', () => {
    const messages = discoveryMessages(breath);
    expect(messages.map((m) => m.topic)).toEqual([
      'homeassistant/sensor/pandahub_a1b2c3d4e5f6_status/config',
      'homeassistant/sensor/pandahub_a1b2c3d4e5f6_chamber/config',
      'homeassistant/sensor/pandahub_a1b2c3d4e5f6_heater/config',
    ]);
    expect(messages[1]?.payload).toMatchObject({ unit_of_measurement: '°C', device_class: 'temperature', state_topic: 'pandahub/a1b2c3d4e5f6/state' });
    expect(stateMessage(breath)).toMatchObject({ status: 'online', chamber: 31.5, on: true });
    expect(topicId('host-192.168.1.50:7125')).toBe('host-192_168_1_50_7125');
  });

  it('announces devices when the broker connects and never subscribes to commands', async () => {
    const published: string[] = [];
    let onConnect = () => undefined as void;
    const client: PublishClient = {
      publish: (topic) => published.push(topic),
      on: (_event, listener) => {
        onConnect = listener;
      },
      end: () => undefined,
    };
    const hub = new DeviceRegistry({ store: { load: async () => [], save: async () => undefined }, socketFactory: () => { throw new Error('none'); }, probe: async () => null, scan: async () => [] });
    const ha = startHomeAssistant(hub, { url: 'mqtt://ha.local' }, () => undefined, () => client);
    onConnect();
    expect(published).toEqual([]);
    expect('subscribe' in client).toBe(false);
    ha.stop();
  });

  it('reads the broker settings and refuses a malformed address', () => {
    const config = loadConfig([], { PANDA_HUB_MQTT_URL: 'mqtt://ha.local:1883', PANDA_HUB_MQTT_USER: 'panda', PANDA_HUB_MQTT_PASSWORD: 'secret' }, '/tmp');
    expect(config.homeAssistant).toEqual({ url: 'mqtt://ha.local:1883', username: 'panda', password: 'secret' });
    expect(loadConfig([], {}, '/tmp').homeAssistant).toBeNull();
    expect(() => loadConfig([], { PANDA_HUB_MQTT_URL: 'http://ha.local' }, '/tmp')).toThrow(/mqtt:\/\//);
  });
});
