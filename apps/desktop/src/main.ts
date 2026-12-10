/**
 * Panda Hub for macOS and Windows. Runs the bridge inside the app on this computer only (127.0.0.1)
 * and shows the web app in a window, so nothing else needs installing or running.
 */
import { app, BrowserWindow, dialog, nativeTheme, session, shell } from 'electron';
import path from 'node:path';
import { startBridge, type RunningBridge } from '../../bridge/src/start';

/** A fixed port keeps the window's address the same between launches; any free port is the fallback. */
const PREFERRED_PORT = 47873;

let bridge: RunningBridge | null = null;
let window: BrowserWindow | null = null;

function log(message: string): void {
  process.stdout.write(`[panda-hub] ${new Date().toISOString()} ${message}\n`);
}

function webDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'web') : path.resolve(__dirname, '../../app/dist');
}

async function launchBridge(): Promise<RunningBridge> {
  const base = {
    host: '127.0.0.1',
    token: null,
    dataDir: path.join(app.getPath('userData'), 'bridge'),
    webDir: webDir(),
    // The release build sets this from the tag, so the app can tell when a newer release is out.
    version: app.getVersion(),
    updateCheck: true,
  };
  try {
    return await startBridge({ ...base, port: PREFERRED_PORT }, log);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    log(`Port ${PREFERRED_PORT} is busy; using any free port`);
    return startBridge({ ...base, port: 0 }, log);
  }
}

function isAppUrl(url: string): boolean {
  return bridge !== null && (url === bridge.url || url.startsWith(`${bridge.url}/`));
}

function createWindow(): void {
  if (!bridge) return;
  window = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    title: 'Panda Hub',
    // Match the app's paper colour so the window doesn't flash before the page paints.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14130F' : '#F4F1EA',
    // The inset title bar is a macOS look; on Windows it would hide the window's own buttons.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { autoHideMenuBar: true }),
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Links to anything but the app open in the default browser; the window never leaves the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => {
    window = null;
  });
  void window.loadURL(bridge.url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(async () => {
    // The app needs no camera, microphone, location or notifications.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    try {
      bridge = await launchBridge();
      log(`Bridge running at ${bridge.url}`);
    } catch (error) {
      dialog.showErrorBox('Panda Hub could not start', error instanceof Error ? error.message : String(error));
      app.quit();
      return;
    }
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // macOS apps stay running with no windows open; everywhere else, closing the window quits.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  let stopping = false;
  app.on('before-quit', (event) => {
    if (!bridge || stopping) return;
    stopping = true;
    event.preventDefault();
    const running = bridge;
    bridge = null;
    running.stop().finally(() => app.quit());
  });
}
