import { DeviceRegistry } from '@panda-hub/core';
import type { BridgeConfig } from './config.js';
import { nodeSocketFactory, openLink, probe, scan } from './discovery.js';
import { createBridgeServer } from './server.js';
import { DeviceStore } from './store.js';

export interface RunningBridge {
  /** Where the bridge is listening, e.g. http://127.0.0.1:8787 */
  readonly url: string;
  stop(): Promise<void>;
}

/** Load saved devices, reconnect them and start serving. Used by the CLI and the desktop app. */
export async function startBridge(config: BridgeConfig, log: (message: string) => void): Promise<RunningBridge> {
  const hub = new DeviceRegistry({
    store: new DeviceStore(config.dataDir, log),
    socketFactory: nodeSocketFactory,
    createLink: (record) => openLink(record),
    probe: (host) => probe(host),
    scan: (savedHosts) => scan({ extraHosts: savedHosts }),
  });
  await hub.start();
  const bridge = createBridgeServer(hub, config, log);
  await new Promise<void>((resolve, reject) => {
    bridge.server.once('error', reject);
    bridge.server.listen(config.port, config.host, () => {
      bridge.server.off('error', reject);
      resolve();
    });
  });
  const address = bridge.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  return {
    url: `http://${host}:${port}`,
    async stop() {
      hub.stop();
      await bridge.close();
    },
  };
}
