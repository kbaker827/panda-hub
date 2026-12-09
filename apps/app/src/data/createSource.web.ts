import { createBridgeSource, loadBridgeSettings } from './bridgeSource';
import type { DeviceSource } from './source';

/** Browsers can't reach the devices themselves, so the web build goes through the bridge. */
export function createSource(): DeviceSource {
  return createBridgeSource(loadBridgeSettings());
}
