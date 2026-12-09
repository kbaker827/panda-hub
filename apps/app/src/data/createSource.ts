import { createDirectSource } from './directSource';
import type { DeviceSource } from './source';

/** Native: talk to the devices directly. The web build uses createSource.web.ts instead. */
export function createSource(): DeviceSource {
  return createDirectSource();
}
