/**
 * Panda Sense Pro: 8-in-1 air quality monitor.
 * It runs an MQTT broker on port 1883 and publishes to `pandasensepro/sensor`
 * (from BTT's own moonraker_panda_sense_pro.conf in bigtreetech/PandaSensePro).
 */
import { getPath, readNumber, type JsonObject } from '../envelope';

export const SENSE_PRO_TOPIC = 'pandasensepro/sensor';

export interface SenseProState {
  readonly kind: 'sensepro';
  readonly temperature: number | null;
  readonly humidity: number | null;
  readonly pm25: number | null;
  readonly pm10: number | null;
  readonly co2: number | null;
  readonly etvoc: number | null;
  readonly formaldehyde: number | null;
  readonly aqi: number | null;
}

/** Readings arrive as {"data": {"temper": 24.1, "pm2.5": 3, ...}}; the link stores the data object under `sensor`. */
export function readSensePro(state: JsonObject): SenseProState {
  const sensor = getPath(state, 'sensor');
  // "pm2.5" has a dot in the key, so it can't go through a dotted path.
  const pm25 = typeof sensor === 'object' && sensor !== null ? (sensor as JsonObject)['pm2.5'] : undefined;
  return {
    kind: 'sensepro',
    temperature: readNumber(state, 'sensor.temper'),
    humidity: readNumber(state, 'sensor.humidity'),
    pm25: readNumber({ value: pm25 }, 'value'),
    pm10: readNumber(state, 'sensor.pm10'),
    co2: readNumber(state, 'sensor.co2'),
    etvoc: readNumber(state, 'sensor.etvoc'),
    formaldehyde: readNumber(state, 'sensor.ch2o'),
    aqi: readNumber(state, 'sensor.aqi'),
  };
}
