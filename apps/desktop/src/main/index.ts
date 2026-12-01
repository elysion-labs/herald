import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { RPCHandler } from '@orpc/server/message-port';
import {
  app,
  autoUpdater,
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

/**
 * 原生窗口控件的高度比顶栏（40px）少 1px：Windows 在 125%、150% 等缩放下会把覆盖层向上取整，
 * 盖住内容面板的上边框。控件区与顶栏同色，少的 1px 看不出来。
 */
const titleBarOverlayHeight = 39;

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
  let closeReminder: AbortController | undefined;

  async function remindBeforeHiding(window: BrowserWindow) {
    if (closeReminder) {
      return;
    }

    closeReminder = new AbortController();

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
        signal: closeReminder.signal,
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
      closeReminder = undefined;
    }
  }

  function showWindow() {
    if (isQuitting) {
      return;
    }

    const window = mainWindow ?? createWindow();

    if (window.isMinimized()) {
      window.restore();
    }

    window.show();
    window.focus();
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

  function beginQuit() {
    isQuitting = true;
    closeReminder?.abort();
  }

  function disposeApp() {
    if (tray.isDestroyed()) {
      return;
    }

    tray.destroy();

    try {
      workspaces.endLiveSessions();
    } catch (error) {
      console.warn('退出时归档直播场次失败，下次启动会重试', error);
    } finally {
      workspaces.dispose();
    }
  }

  app.on('before-quit', beginQuit);
  app.once('will-quit', disposeApp);

  // 安装更新时，Electron 会在 before-quit 之前尝试关闭窗口。
  if (process.platform === 'win32' || process.platform === 'darwin') {
    autoUpdater.on('before-quit-for-update', beginQuit);
  }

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
      titleBarOverlay: { ...colors, height: titleBarOverlayHeight },
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        sandbox: true,
        contextIsolation: true,
        webviewTag: true,
        autoplayPolicy: 'no-user-gesture-required',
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
    window.on('session-end', () => {
      // Windows 注销和关机可能跳过应用级退出事件。
      beginQuit();
      window.destroy();
      disposeApp();
    });

    const contents = window.webContents;

    const updateColors = () => {
      const next = windowColors();
      window.setBackgroundColor(next.color);
      window.setTitleBarOverlay({ ...next, height: titleBarOverlayHeight });
    };

    nativeTheme.on('updated', updateColors);
    attachLoginPortals(contents, workspaces.list);

    const browsers = createWorkspaceBrowsers(window, {
      muted: () => workspaces.settings.browser().muted,
    });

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

    return window;
  }

  createWindow();
  app.on('activate', showWindow);
  app.on('second-instance', showWindow);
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
