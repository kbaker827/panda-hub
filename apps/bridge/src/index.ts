#!/usr/bin/env node
import { DeviceRegistry } from '@panda-hub/core';
import { loadConfig } from './config.js';
import { nodeSocketFactory, openLink, probe, scan } from './discovery.js';
import { createBridgeServer } from './server.js';
import { DeviceStore } from './store.js';

function log(message: string): void {
  process.stdout.write(`[panda-hub] ${new Date().toISOString()} ${message}\n`);
}

async function main(): Promise<void> {
  const config = loadConfig(process.argv.slice(2), process.env, process.cwd());
  const hub = new DeviceRegistry({
    store: new DeviceStore(config.dataDir),
    socketFactory: nodeSocketFactory,
    createLink: (record) => openLink(record),
    probe: (host) => probe(host),
    scan: (savedHosts) => scan({ extraHosts: savedHosts }),
  });
  await hub.start();
  const bridge = createBridgeServer(hub, config, log);
  bridge.server.listen(config.port, config.host, () => {
    log(`Listening on http://${config.host}:${config.port}${config.token ? ' (token required)' : ' (this computer only)'}`);
    log(config.webDir ? `Serving the web app from ${config.webDir}` : 'No web app folder set; API only');
  });

  const shutdown = () => {
    hub.stop();
    bridge.close().then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`[panda-hub] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
