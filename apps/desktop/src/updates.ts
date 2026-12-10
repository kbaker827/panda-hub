/**
 * Updates for the installed Windows app: download a newer release from GitHub in the background
 * and install it when Panda Hub next quits. Checks once at start and then every six hours.
 */
import { autoUpdater } from 'electron-updater';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export function startAutoUpdates(log: (message: string) => void, notify: (title: string, body: string) => void): void {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = { info: (m: unknown) => log(`Updater: ${String(m)}`), warn: (m: unknown) => log(`Updater: ${String(m)}`), error: (m: unknown) => log(`Updater: ${String(m)}`), debug: () => undefined };
  autoUpdater.on('update-downloaded', (info) => {
    notify('Panda Hub update ready', `Version ${info.version} installs the next time you quit Panda Hub.`);
  });
  autoUpdater.on('error', (error) => log(`Update check failed: ${error.message}`));
  const check = () => {
    autoUpdater.checkForUpdates().catch((error: unknown) => log(`Update check failed: ${error instanceof Error ? error.message : String(error)}`));
  };
  check();
  setInterval(check, CHECK_EVERY_MS).unref();
}
