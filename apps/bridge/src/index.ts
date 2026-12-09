#!/usr/bin/env node
import { loadConfig } from './config.js';
import { startBridge } from './start.js';

function log(message: string): void {
  process.stdout.write(`[panda-hub] ${new Date().toISOString()} ${message}\n`);
}

async function main(): Promise<void> {
  const config = loadConfig(process.argv.slice(2), process.env, process.cwd());
  const bridge = await startBridge(config, log);
  log(`Listening on ${bridge.url}${config.token ? ' (token required)' : ' (this computer only)'}`);
  log(config.webDir ? `Serving the web app from ${config.webDir}` : 'No web app folder set; API only');

  const shutdown = () => {
    bridge.stop().then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`[panda-hub] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
