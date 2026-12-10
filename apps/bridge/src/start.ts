import { DeviceRegistry, type Alert } from '@panda-hub/core';
import { startServices } from './services.js';
import { startHomeAssistant } from './homeassistant.js';
import type { BridgeConfig } from './config.js';
import { nodeSocketFactory, openLink, probe, scan } from './discovery.js';
import { createBridgeServer, type AppUpdates } from './server.js';
import { DeviceStore } from './store.js';

export interface RunningBridge {
  /** Where the bridge is listening, e.g. http://127.0.0.1:8787 */
  readonly url: string;
  /** Called for each alert: drying done, print finished, a device offline, an automation that acted. */
  onAlert(listener: (alert: Alert) => void): () => void;
  /** Whether an alert should pop up as a notification, under the user's notification settings. */
  notifies(alert: Alert): boolean;
  stop(): Promise<void>;
}

/** Load saved devices, reconnect them and start serving. Used by the CLI and the desktop app. */
export interface StartOptions {
  /** The desktop app's self-update, offered as "Restart to update" in the web app. */
  readonly appUpdates?: AppUpdates;
}

export async function startBridge(config: BridgeConfig, log: (message: string) => void, options: StartOptions = {}): Promise<RunningBridge> {
  const hub = new DeviceRegistry({
    store: new DeviceStore(config.dataDir, log),
    socketFactory: nodeSocketFactory,
    createLink: (record) => openLink(record),
    probe: (host) => probe(host),
    scan: (savedHosts) => scan({ extraHosts: savedHosts }),
  });
  await hub.start();
  const services = await startServices(hub, config.dataDir, log);
  const bridge = createBridgeServer(hub, config, log, { services, appUpdates: options.appUpdates });
  const homeAssistant = config.homeAssistant ? startHomeAssistant(hub, config.homeAssistant, log) : null;
  try {
    await new Promise<void>((resolve, reject) => {
      bridge.server.once('error', reject);
      bridge.server.listen(config.port, config.host, () => {
        bridge.server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    // The caller may try another port; don't leave this attempt's device connections running.
    homeAssistant?.stop();
    services.stop();
    hub.stop();
    await bridge.close();
    throw error;
  }
  const address = bridge.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  return {
    url: `http://${host}:${port}`,
    onAlert: (listener) => services.alerts.onAlert(listener),
    notifies: (alert) => services.notifies(alert),
    async stop() {
      homeAssistant?.stop();
      services.stop();
      hub.stop();
      await bridge.close();
    },
  };
}
