/**
 * Updates for the installed Windows app and the Linux AppImage: download a newer release from
 * GitHub in the background, then install it when Panda Hub quits or when the user picks
 * "Restart to update" (tray menu, or the app's Menu). Checks at start and every six hours.
 */
import { autoUpdater } from 'electron-updater';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export interface DesktopUpdates {
  /** A downloaded update is waiting. */
  readyToInstall(): boolean;
  /** The version waiting to install, e.g. "0.6.2". */
  readyVersion(): string | null;
  /** Quit, install the downloaded update and start the new version. */
  install(): void;
  start(): void;
}

export function createDesktopUpdates(
  log: (message: string) => void,
  notify: (title: string, body: string) => void,
  /** Called when an update is ready, e.g. to add "Restart to update" to the tray menu. */
  onReady: () => void,
  /** Called just before quitting to install, so closing the window doesn't stop it. */
  beforeInstall: () => void,
): DesktopUpdates {
  let ready: string | null = null;
  return {
    readyToInstall: () => ready !== null,
    readyVersion: () => ready,
    install() {
      if (!ready) return;
      beforeInstall();
      // Silent install, then start the new version.
      autoUpdater.quitAndInstall(true, true);
    },
    start() {
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.logger = {
        info: (m: unknown) => log(`Updater: ${String(m)}`),
        warn: (m: unknown) => log(`Updater: ${String(m)}`),
        error: (m: unknown) => log(`Updater: ${String(m)}`),
        debug: () => undefined,
      };
      autoUpdater.on('update-downloaded', (info) => {
        ready = info.version;
        onReady();
        notify('Panda Hub update ready', `Version ${info.version} is downloaded. Choose Restart to update in the tray menu or the app's Menu, or it installs the next time you quit.`);
      });
      autoUpdater.on('error', (error) => log(`Update check failed: ${error.message}`));
      const check = () => {
        autoUpdater.checkForUpdates().catch((error: unknown) => log(`Update check failed: ${error instanceof Error ? error.message : String(error)}`));
      };
      check();
      setInterval(check, CHECK_EVERY_MS).unref();
    },
  };
}
