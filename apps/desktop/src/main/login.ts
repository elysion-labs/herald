import type { WebContents } from 'electron';

import { platformLogin, platforms, workspacePartition } from '../shared/platforms.ts';
import { accountCleanup, workspaceSession } from './workspace-session.ts';

export function attachLoginPortals(contents: WebContents, workspaces: () => { id: string }[]) {
  const portalFor = (url: string) =>
    platforms.find(platform => platformLogin[platform].url === url);

  contents.on('will-attach-webview', (event, preferences, params) => {
    const platform = portalFor(params.src);

    const workspace = platform
      ? workspaces().find(({ id }) => workspacePartition(id) === params.partition)
      : undefined;

    if (!platform || !workspace) {
      event.preventDefault();

      return;
    }

    const browser = workspaceSession(workspace.id);

    if (accountCleanup(browser, platform)) {
      event.preventDefault();

      return;
    }

    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.nodeIntegrationInSubFrames = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
    preferences.webSecurity = true;
    preferences.webviewTag = false;
    preferences.session = browser;
  });

  contents.on('did-attach-webview', (_event, guest) => {
    // 同一分区可以同时有两个登录页，各自按首个官方入口固定导航范围。
    let platform = portalFor(guest.getURL());

    guest.on('did-start-navigation', event => {
      if (event.isMainFrame) {
        platform ??= portalFor(event.url);
      }
    });

    const allows = (input: string) => {
      const url = URL.parse(input);
      platform ??= portalFor(input);
      const domain = platform && platformLogin[platform].domain;

      return (
        domain !== undefined &&
        url?.protocol === 'https:' &&
        (url.hostname === domain || url.hostname.endsWith(`.${domain}`))
      );
    };

    guest.on('will-frame-navigate', event => {
      if (event.isMainFrame && !allows(event.url)) {
        event.preventDefault();
      }
    });
    guest.on('will-redirect', event => {
      if (event.isMainFrame && !allows(event.url)) {
        event.preventDefault();
      }
    });
    guest.setWindowOpenHandler(({ url }) => {
      if (allows(url)) {
        void guest.loadURL(url).catch(() => undefined);
      }

      return { action: 'deny' };
    });
  });
}
