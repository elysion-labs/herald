import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { RPCHandler } from '@orpc/server/message-port';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Tray,
} from 'electron';

import { rpcPortMessage } from '../shared/platforms.ts';
import { desktopVersion } from '../shared/version.ts';
import { createWorkspaceBrowsers } from './browser.ts';
import { attachLoginPortals } from './login.ts';
import { allowMicrophone } from './microphone-permission.ts';
import { createRouter } from './router.ts';
import { createUpdateChecker } from './update-checker.ts';
import { createVoiceModels } from './voice-models.ts';
import { windowCloseAction } from './window-close.ts';
import { openWorkspaces } from './workspaces.ts';

const appId = 'com.elysionjs.herald';

function windowColors() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#0a0a0b', symbolColor: '#f4f4f5' }
    : { color: '#f4f4f5', symbolColor: '#18181b' };
}

async function start() {
  await app.whenReady();

  if (process.platform === 'win32') {
    app.setAppUserModelId(appId);
  }

  Menu.setApplicationMenu(null);

  const directory = app.getPath('userData');
  const workspaces = openWorkspaces(directory);
  nativeTheme.themeSource = workspaces.settings.theme();
  const updates = createUpdateChecker(desktopVersion, workspaces.settings);
  const voiceModels = createVoiceModels(directory);
  const iconPath = join(app.getAppPath(), 'resources/herald-app-icon.png');
  let mainWindow: BrowserWindow | undefined;
  let isQuitting = false;
  let isShowingCloseReminder = false;

  async function remindBeforeHiding(window: BrowserWindow) {
    if (isShowingCloseReminder) {
      return;
    }

    isShowingCloseReminder = true;

    try {
      const { response, checkboxChecked } = await dialog.showMessageBox(window, {
        type: 'info',
        title: 'Herald',
        message: 'Herald 将最小化到系统托盘继续运行',
        detail: '如需彻底退出，请在托盘图标上右键选择「彻底退出」。',
        buttons: ['最小化到托盘', '彻底退出', '取消'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: '不再提醒',
        noLink: true,
      });

      if (isQuitting || window.isDestroyed()) {
        return;
      }

      if (response === 0) {
        if (checkboxChecked) {
          workspaces.settings.saveWindow({ remindOnClose: false });
        }

        window.hide();
      } else if (response === 1) {
        app.quit();
      }
    } catch (error) {
      console.warn('处理关闭提醒失败', error);
    } finally {
      isShowingCloseReminder = false;
    }
  }

  function showWindow() {
    if (!mainWindow || isQuitting) {
      return;
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.show();
    mainWindow.focus();
  }

  const icon = nativeImage.createFromPath(iconPath);
  const traySize = process.platform === 'win32' ? 16 : 22;
  const trayIcon = icon.resize({ width: traySize, height: traySize });
  trayIcon.addRepresentation({
    scaleFactor: 2,
    buffer: icon.resize({ width: traySize * 2, height: traySize * 2 }).toPNG(),
  });
  const tray = new Tray(trayIcon);
  tray.setToolTip('Herald');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 Herald', click: showWindow },
      { label: '彻底退出', click: () => app.quit() },
    ]),
  );
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);

  app.on('before-quit', () => {
    isQuitting = true;
  });
  app.once('will-quit', () => tray.destroy());
  app.once('before-quit', () => workspaces.dispose());

  function createWindow() {
    const colors = windowColors();

    const window = new BrowserWindow({
      title: 'Herald',
      icon: iconPath,
      width: 1440,
      height: 920,
      minWidth: 900,
      minHeight: 580,
      backgroundColor: colors.color,
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...colors, height: 40 },
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        sandbox: true,
        contextIsolation: true,
        webviewTag: true,
        backgroundThrottling: false,
      },
    });

    mainWindow = window;

    window.on('close', event => {
      if (isQuitting) {
        return;
      }

      event.preventDefault();

      const action = windowCloseAction(workspaces.settings.window());

      if (action === 'quit') {
        queueMicrotask(() => app.quit());
      } else if (action === 'hide') {
        window.hide();
      } else {
        void remindBeforeHiding(window);
      }
    });

    const contents = window.webContents;

    const updateColors = () => {
      const next = windowColors();
      window.setBackgroundColor(next.color);
      window.setTitleBarOverlay({ ...next, height: 40 });
    };

    nativeTheme.on('updated', updateColors);
    attachLoginPortals(contents, workspaces.list);
    const browsers = createWorkspaceBrowsers(window);
    const { router, dispose } = createRouter(workspaces, browsers, window, voiceModels, updates);
    const handler = new RPCHandler(router);
    const ports = new Set<Electron.MessagePortMain>();

    const bindPort = (event: Electron.IpcMainEvent) => {
      if (
        event.sender !== contents ||
        event.senderFrame !== contents.mainFrame ||
        event.ports.length !== 1
      ) {
        return;
      }

      const [port] = event.ports;
      ports.add(port);
      port.on('close', () => ports.delete(port));
      handler.upgrade(port);
      port.start();
    };

    ipcMain.on(rpcPortMessage, bindPort);
    window.on('closed', () => {
      mainWindow = undefined;
      nativeTheme.off('updated', updateColors);
      dispose();
      ipcMain.off(rpcPortMessage, bindPort);

      for (const port of ports) {
        port.close();
      }
    });

    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());

    const devUrl = process.env.ELECTRON_RENDERER_URL;
    const rendererFile = join(import.meta.dirname, '../renderer/index.html');
    allowMicrophone(contents, devUrl ?? pathToFileURL(rendererFile).href);

    if (devUrl) {
      void window.loadURL(devUrl);
    } else {
      void window.loadFile(rendererFile);
    }
  }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}

if (app.requestSingleInstanceLock()) {
  void start();
} else {
  app.quit();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
