import { session } from 'electron';
import type { Session, WebContents } from 'electron';

import { accountPartition, platformLogin, platforms } from '../shared/platforms.ts';
import { isClearingAccount } from './platform-accounts.ts';

export function attachLoginPortals(contents: WebContents, workspaces: () => { id: string }[]) {
  const domains = new WeakMap<Session, string>();

  contents.on('will-attach-webview', (event, preferences, params) => {
    const platform = platforms.find(item => platformLogin[item].url === params.src);

    const workspace = platform
      ? workspaces().find(({ id }) => accountPartition(id, platform) === params.partition)
      : undefined;

    if (!platform || !workspace || isClearingAccount(workspace.id, platform)) {
      event.preventDefault();

      return;
    }

    const browser = session.fromPartition(accountPartition(workspace.id, platform));
    domains.set(browser, platformLogin[platform].domain);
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
    const domain = domains.get(guest.session);

    const allows = (input: string) => {
      const url = URL.parse(input);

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
