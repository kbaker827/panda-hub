// Bundles the Electron main process, the bridge and its dependencies into one file,
// so the packaged app needs no node_modules.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  minify: false,
  // electron is provided at runtime; ws's optional native speedups are skipped when absent.
  external: ['electron', 'bufferutil', 'utf-8-validate'],
  logLevel: 'info',
});
