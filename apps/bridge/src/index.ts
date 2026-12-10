#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { loadConfig } from './config.js';
import { startBridge } from './start.js';

function log(message: string): void {
  process.stdout.write(`[panda-hub] ${new Date().toISOString()} ${message}\n`);
}

/** The bridge's own version, from its package.json (one level up from both src/ and dist/). */
function packageVersion(): string | null {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const config = { ...loadConfig(process.argv.slice(2), process.env, process.cwd()), version: packageVersion() };
  const bridge = await startBridge(config, log);
  log(`Listening on ${bridge.url}${config.token ? ' (token required)' : ' (this computer only)'}`);
  log(config.webDir ? `Serving the web app from ${config.webDir}` : 'No web app folder set; API only');
  log(config.updateCheck ? `Version ${config.version ?? 'unknown'}; checking GitHub for newer releases` : 'Update checks are off');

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
