/**
 * Panda Hub for macOS, Windows and Linux. Runs the bridge inside the app on this computer only (127.0.0.1)
 * and shows the web app in a window, so nothing else needs installing or running.
 * It stays in the tray (menu bar on macOS) with the window closed, so alerts and automations keep working.
 */
import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, Notification, session, shell, Tray } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Alert } from '@panda-hub/core';
import { startBridge, type RunningBridge } from '../../bridge/src/start';
import { createDesktopUpdates, type DesktopUpdates } from './updates';

/**
 * Fixed ports keep the window's address (and with it the saved appearance setting) the same between
 * launches. Several are tried before falling back to any free port.
 */
const PREFERRED_PORTS = [47873, 47874, 47875, 47876, 47877];
const APP_ID = 'dev.pandahub.desktop';

let bridge: RunningBridge | null = null;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let toldAboutTray = false;
let updates: DesktopUpdates | null = null;

function log(message: string): void {
  process.stdout.write(`[panda-hub] ${new Date().toISOString()} ${message}\n`);
}

function webDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'web') : path.resolve(__dirname, '../../app/dist');
}

function iconPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.resolve(__dirname, '../build/icon.png');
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
  for (const port of PREFERRED_PORTS) {
    try {
      return await startBridge({ ...base, port }, log, { appUpdates: updates ?? undefined });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      log(`Port ${port} is busy`);
    }
  }
  log('Every preferred port is busy; using any free port');
  return startBridge({ ...base, port: 0 }, log, { appUpdates: updates ?? undefined });
}

function isAppUrl(url: string): boolean {
  return bridge !== null && (url === bridge.url || url.startsWith(`${bridge.url}/`));
}

function showWindow(): void {
  if (!window) {
    createWindow();
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function createWindow(): void {
  if (!bridge) return;
  window = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    title: 'Panda Hub',
    icon: process.platform === 'darwin' ? undefined : iconPath(),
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
  // Closing the window keeps Panda Hub running in the tray; Quit from the tray menu ends it.
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window?.hide();
    if (!toldAboutTray && process.platform !== 'darwin') {
      toldAboutTray = true;
      notify('Panda Hub is still running', 'It keeps watching your devices from the tray. Right-click its icon to quit.');
    }
  });
  window.on('closed', () => {
    window = null;
  });
  void window.loadURL(bridge.url);
}

function notify(title: string, body: string): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, icon: process.platform === 'darwin' ? undefined : iconPath() });
  notification.on('click', showWindow);
  notification.show();
}

function trayMenu(): Menu {
  // Electron can only set sign-in items on macOS and Windows.
  const loginItems: Electron.MenuItemConstructorOptions[] =
    process.platform === 'linux'
      ? []
      : [
          {
            label: 'Start when I sign in',
            type: 'checkbox',
            checked: app.getLoginItemSettings().openAtLogin,
            click: (item) => {
              app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] });
            },
          },
          { type: 'separator' },
        ];
  const ready = updates?.readyVersion() ?? null;
  const updateItems: Electron.MenuItemConstructorOptions[] = ready
    ? [{ label: `Restart to update to v${ready}`, click: () => updates?.install() }, { type: 'separator' }]
    : [];
  return Menu.buildFromTemplate([
    { label: 'Open Panda Hub', click: showWindow },
    { type: 'separator' },
    ...updateItems,
    ...loginItems,
    {
      label: 'Quit Panda Hub',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconPath()).resize({ width: process.platform === 'darwin' ? 18 : 16 });
  tray = new Tray(image);
  tray.setToolTip('Panda Hub');
  tray.setContextMenu(trayMenu());
  tray.on('click', showWindow);
  // The menu's checkbox reflects the current login setting each time it opens.
  tray.on('right-click', () => tray?.setContextMenu(trayMenu()));
}

function onAlert(alert: Alert): void {
  // The notification settings in the app's Menu decide what pops up; every alert is still listed there.
  if (bridge?.notifies(alert) !== false) notify(alert.title, alert.body);
}

/** The installed Windows app and the Linux AppImage update themselves; the zip, the .deb and the unsigned Mac app don't. */
function updatesItself(): boolean {
  const windowsInstall = process.platform === 'win32' && existsSync(path.join(path.dirname(process.execPath), 'Uninstall Panda Hub.exe'));
  const appImage = process.platform === 'linux' && Boolean(process.env.APPIMAGE);
  return app.isPackaged && (windowsInstall || appImage);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId(APP_ID); // Windows shows notifications only for apps with an id.
  app.on('second-instance', showWindow);

  app.whenReady().then(async () => {
    // The app needs no camera, microphone, location or notifications from the page.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    if (updatesItself()) {
      updates = createDesktopUpdates(
        log,
        notify,
        () => tray?.setContextMenu(trayMenu()),
        () => {
          quitting = true;
        },
      );
    }
    try {
      bridge = await launchBridge();
      log(`Bridge running at ${bridge.url}`);
    } catch (error) {
      dialog.showErrorBox('Panda Hub could not start', error instanceof Error ? error.message : String(error));
      quitting = true;
      app.quit();
      return;
    }
    bridge.onAlert(onAlert);
    createTray();
    // Started at sign-in: stay in the tray until the user opens the window.
    const hidden = process.argv.includes('--hidden');
    if (!hidden) createWindow();
    updates?.start();
    app.on('activate', showWindow);
  });

  // Panda Hub keeps running with no windows open; it lives in the tray.
  app.on('window-all-closed', () => undefined);

  let stopping = false;
  app.on('before-quit', (event) => {
    quitting = true;
    if (!bridge || stopping) return;
    stopping = true;
    event.preventDefault();
    const running = bridge;
    bridge = null;
    tray?.destroy();
    running.stop().finally(() => app.quit());
  });
}
