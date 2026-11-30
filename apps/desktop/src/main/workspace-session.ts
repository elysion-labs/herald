import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { LivePlatform } from '@herald/live';
import { session, webContents } from 'electron';
import type { Session } from 'electron';

import { platforms, workspacePartition } from '../shared/platforms.ts';

const platformDomains = {
  bilibili: ['bilibili.com', 'hdslb.com', 'biliapi.com', 'biliapi.net', 'bilivideo.com', 'b23.tv'],
  douyin: ['douyin.com', 'iesdouyin.com', 'douyinvod.com', 'douyinpic.com'],
} satisfies Record<LivePlatform, string[]>;

export function platformForHost(host: string) {
  const hostname = host.replace(/^\./, '').replace(/\.$/, '').toLowerCase();

  return platforms.find(platform =>
    platformDomains[platform].some(
      domain => hostname === domain || hostname.endsWith(`.${domain}`),
    ),
  );
}

function platformOrigin(url: string) {
  const parsed = URL.parse(url);

  if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
    return undefined;
  }

  const platform = platformForHost(parsed.hostname);

  return platform && { platform, origin: parsed.origin };
}

interface SessionState {
  file?: string;
  origins: Set<string>;
  clearing: Partial<Record<LivePlatform, Promise<void>>>;
  clearingAll?: Promise<void>;
}

const states = new WeakMap<Session, SessionState>();

function readOrigins(file: string | undefined) {
  if (file) {
    try {
      const saved: unknown = JSON.parse(readFileSync(file, 'utf8'));

      if (Array.isArray(saved)) {
        return new Set(
          saved
            .flatMap(url => (typeof url === 'string' ? [platformOrigin(url)?.origin] : []))
            .filter(origin => origin !== undefined),
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('读取直播平台站点记录失败', error);
      }
    }
  }

  return new Set<string>();
}

export function workspaceSession(workspaceId: string) {
  const browser = session.fromPartition(workspacePartition(workspaceId));

  if (states.has(browser)) {
    return browser;
  }

  const path = browser.getStoragePath();
  const file = path ? join(path, 'herald-platform-origins.json') : undefined;
  const state: SessionState = { file, origins: readOrigins(file), clearing: {} };
  states.set(browser, state);
  browser.setPermissionCheckHandler(() => false);
  browser.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browser.on('will-download', event => event.preventDefault());

  const urls = Object.values(platformDomains).flatMap(domains =>
    domains.map(domain => `*://*.${domain}/*`),
  );

  browser.webRequest.onBeforeRequest({ urls }, ({ url }, callback) => {
    const site = platformOrigin(url);
    const cancel = Boolean(state.clearingAll ?? (site && state.clearing[site.platform]));

    if (site && !cancel && !state.origins.has(site.origin)) {
      state.origins.add(site.origin);

      if (path && file) {
        try {
          // 站点存储按来源清理，记录访问过的子域和端口以便重启后退出登录。
          mkdirSync(path, { recursive: true });
          writeFileSync(`${file}.tmp`, JSON.stringify([...state.origins]));
          renameSync(`${file}.tmp`, file);
        } catch (error) {
          console.warn('保存直播平台站点记录失败', error);
        }
      }
    }

    callback({ cancel });
  });

  return browser;
}

export function accountCleanup(browser: Session, platform: LivePlatform) {
  const state = states.get(browser);

  return state?.clearingAll ?? state?.clearing[platform];
}

export function clearPlatformAccount(workspaceId: string, platform: LivePlatform) {
  const browser = workspaceSession(workspaceId);
  const state = states.get(browser)!;
  const pending = accountCleanup(browser, platform);

  if (pending) {
    return pending;
  }

  const cleanup = Promise.resolve()
    .then(async () => {
      closeLoginGuests(browser, platform);
      const hosts = new Set<string>(platformDomains[platform]);

      for (const { domain } of await browser.cookies.get({})) {
        if (domain && platformForHost(domain) === platform) {
          hosts.add(domain.replace(/^\./, ''));
        }
      }

      const origins = [...hosts].flatMap(host => [`https://${host}`, `http://${host}`]);

      for (const origin of state.origins) {
        if (platformOrigin(origin)?.platform === platform) {
          origins.push(origin);
        }
      }

      // Chromium 会按注册域名清理 Cookie，站点存储则按来源清理。
      const targets = [...new Set(origins)];
      await browser.clearData({
        origins: targets,
        originMatchingMode: 'origin-in-all-contexts',
        dataTypes: [
          'cookies',
          'localStorage',
          'indexedDB',
          'fileSystems',
          'serviceWorkers',
          'webSQL',
          'backgroundFetch',
        ],
      });
      // 单独清理 Cache Storage，避免影响其他网站的 HTTP 缓存。
      await Promise.all(
        targets.map(origin => browser.clearStorageData({ origin, storages: ['cachestorage'] })),
      );
      await browser.cookies.flushStore();
    })
    .finally(() => {
      delete state.clearing[platform];
    });

  state.clearing[platform] = cleanup;

  return cleanup;
}

export function clearWorkspaceSession(workspaceId: string) {
  const browser = workspaceSession(workspaceId);
  const state = states.get(browser)!;
  state.clearingAll ??= Promise.resolve().then(async () => {
    closeLoginGuests(browser);
    await Promise.allSettled(Object.values(state.clearing));
    await browser.clearData();
    await browser.cookies.flushStore();

    if (state.file) {
      rmSync(state.file, { force: true });
      rmSync(`${state.file}.tmp`, { force: true });
    }

    state.origins.clear();
  });

  return state.clearingAll;
}

function closeLoginGuests(browser: Session, platform?: LivePlatform) {
  for (const guest of webContents.getAllWebContents()) {
    if (guest.getType() !== 'webview' || guest.session !== browser) {
      continue;
    }

    if (!platform || platformOrigin(guest.getURL())?.platform === platform) {
      guest.close();
    }
  }
}
