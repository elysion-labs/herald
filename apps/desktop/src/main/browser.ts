import { randomUUID } from 'node:crypto';
import { EventEmitter, on } from 'node:events';
import { isIP } from 'node:net';

import type { BrowserContents, BrowserInteraction } from '@herald/browser-tool';
import type { LivePlatform } from '@herald/live';
import { nativeImage, screen, WebContentsView } from 'electron';
import type { BrowserWindow, Rectangle, WebContents } from 'electron';

import { browserViewport } from '../shared/browser-preview.ts';
import { showBrowserPointer } from './browser-pointer.ts';
import { platformForHost, workspaceSession } from './workspace-session.ts';

function webUrl(input: string) {
  const url = URL.parse(input);

  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new TypeError('请输入有效的 HTTP 或 HTTPS 网页地址。');
  }

  return url;
}

function agentUrl(input: string) {
  const url = webUrl(input);
  const host = url.hostname.replace(/\.$/, '');

  if (
    url.protocol !== 'https:' ||
    !host.includes('.') ||
    isIP(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    throw new TypeError('Agent 需要公开的 HTTPS 网页地址。');
  }

  return url.href;
}

function isWebUrl(input: string) {
  try {
    webUrl(input);

    return true;
  } catch {
    return false;
  }
}

function connectDebugger(contents: WebContents) {
  const devtools = contents.debugger;

  if (!devtools.isAttached()) {
    devtools.attach();
  }

  return devtools;
}

async function captureScreenshot(contents: WebContents) {
  const devtools = connectDebugger(contents);

  const reply: { data: string } = await devtools.sendCommand('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });

  const image = nativeImage.createFromBuffer(Buffer.from(reply.data, 'base64'));

  if (image.isEmpty()) {
    return null;
  }

  const { width, height } = image.getSize();
  const scale = Math.min(1, 1280 / width, 960 / height);

  const preview =
    scale === 1 ? image : image.resize({ width: Math.max(1, Math.floor(width * scale)) });

  return { mimeType: 'image/png' as const, data: preview.toPNG().toString('base64') };
}

function createWorkspaceBrowser(window: BrowserWindow, workspaceId: string, muted: () => boolean) {
  const browserSession = workspaceSession(workspaceId);
  const events = new EventEmitter();
  const tabs = new Map<string, WebContentsView>();
  /** agent 运行打开的标签页及其所属运行，运行结束后关闭。 */
  const owners = new Map<string, symbol>();
  const favicons = new Map<string, string>();
  const pendingUrls = new WeakMap<WebContentsView, string>();
  const scales = new WeakMap<WebContentsView, number>();
  let activeId: string | null = null;
  let foreground = false;
  let disposed = false;
  let bounds: Rectangle | undefined;
  let pointerInside = false;
  let pointerTimer: ReturnType<typeof setInterval> | undefined;

  function lookup(id?: string) {
    if (id !== undefined) {
      const view = tabs.get(id);

      if (!view) {
        throw new Error('网页标签页不存在。');
      }

      return view;
    }

    return activeId ? tabs.get(activeId) : undefined;
  }

  function list() {
    return {
      activeId,
      tabs: [...tabs].map(([id, { webContents }]) => ({
        id,
        url: webContents.getURL(),
        title: webContents.getTitle(),
        audible: webContents.isCurrentlyAudible(),
        favicon: favicons.get(id),
      })),
    };
  }

  function state() {
    const contents = lookup()?.webContents;

    return {
      ...list(),
      url: contents?.getURL() ?? '',
      loading: contents?.isLoading() ?? false,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      open: Boolean(contents),
      muted: muted(),
      pointerInside,
    };
  }

  function changed() {
    events.emit('change');
  }

  function setPointerInside(next: boolean) {
    if (next !== pointerInside) {
      pointerInside = next;
      changed();
    }
  }

  function checkPointer() {
    const view = lookup();

    if (!window.isFocused() || !view?.getVisible()) {
      setPointerInside(false);

      return;
    }

    const cursor = screen.getCursorScreenPoint();
    const origin = window.getContentBounds();
    const frame = view.getBounds();
    const x = cursor.x - origin.x - frame.x;
    const y = cursor.y - origin.y - frame.y;
    setPointerInside(x >= 0 && y >= 0 && x < frame.width && y < frame.height);
  }

  function trackPointer(enabled: boolean) {
    if (enabled) {
      // 原生视图的位置可能在鼠标静止时改变，移入和移出事件无法覆盖这种情况。
      pointerTimer ??= setInterval(checkPointer, 80);
      checkPointer();

      return;
    }

    clearInterval(pointerTimer);
    pointerTimer = undefined;
    setPointerInside(false);
  }

  function fitView(view: WebContentsView, frame: Rectangle) {
    view.setBounds(frame);

    // 空白标签页还没有可应用模拟参数的网页渲染视图。
    if (!isWebUrl(view.webContents.getURL())) {
      return;
    }

    const scale = Math.min(
      frame.width / browserViewport.width,
      frame.height / browserViewport.height,
    );

    if (scales.get(view) === scale) {
      return;
    }

    // 保持网页的 CSS 视口固定，只缩放嵌入视图的输出与交互坐标。
    view.webContents.enableDeviceEmulation({
      screenPosition: 'desktop',
      screenSize: browserViewport,
      viewPosition: { x: 0, y: 0 },
      deviceScaleFactor: 0,
      viewSize: browserViewport,
      scale,
    });
    scales.set(view, scale);
  }

  function syncBounds() {
    if (window.isDestroyed()) {
      return;
    }

    const [width, height] = window.getContentSize();
    const area = foreground ? bounds : undefined;

    const frame =
      area && area.x < width && area.y < height
        ? {
            ...area,
            width: Math.min(area.width, width - area.x),
            height: Math.min(area.height, height - area.y),
          }
        : undefined;

    if (!frame) {
      setPointerInside(false);
    }

    for (const [id, view] of tabs) {
      if (id !== activeId) {
        view.setVisible(false);

        continue;
      }

      const hasPage = isWebUrl(view.webContents.getURL()) || view.webContents.isLoading();
      view.setVisible(Boolean(frame) && hasPage);
      // 后台助手仍可以读取和操作网页，但原生视图只挂在当前工作区的预览位置。
      fitView(view, frame ?? { x: 0, y: 0, ...browserViewport });
    }
  }

  function select(id: string) {
    if (id === activeId) {
      return;
    }

    lookup(id);
    activeId = id;
    setPointerInside(false);
    syncBounds();
    changed();
  }

  function close(requestedId?: string) {
    const id = requestedId ?? activeId;

    if (!id) {
      return;
    }

    const view = lookup(id);
    const ids = [...tabs.keys()];
    const index = ids.indexOf(id);
    tabs.delete(id);
    owners.delete(id);
    favicons.delete(id);

    if (activeId === id) {
      activeId = ids[index + 1] ?? ids[index - 1] ?? null;
      setPointerInside(false);
    }

    if (view && !window.isDestroyed()) {
      window.contentView.removeChildView(view);
    }

    if (view && !view.webContents.isDestroyed()) {
      view.webContents.close();
    }

    syncBounds();
    changed();
  }

  function createTab(owner?: symbol) {
    if (disposed) {
      throw new Error('工作区浏览器已关闭。');
    }

    const id = randomUUID();

    const view = new WebContentsView({
      webPreferences: {
        session: browserSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    view.setVisible(false);
    view.setBorderRadius(9);
    window.contentView.addChildView(view);
    tabs.set(id, view);

    if (owner) {
      owners.set(id, owner);
    }

    const contents = view.webContents;
    contents.setAudioMuted(muted());
    // 标签页开始或停止发声时刷新状态，标签上显示正在播放的图标。
    contents.on('audio-state-changed', changed);
    contents.on('will-frame-navigate', event => {
      if (!event.isMainFrame) {
        return;
      }

      if (isWebUrl(event.url)) {
        pendingUrls.set(view, event.url);
      } else {
        event.preventDefault();
      }
    });
    contents.on('will-redirect', event => {
      if (!event.isMainFrame) {
        return;
      }

      if (isWebUrl(event.url)) {
        pendingUrls.set(view, event.url);
      } else {
        event.preventDefault();
      }
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) {
        // agent 页面弹出的标签页归属同一次运行，随运行一起清理。
        const opener = owners.get(id);
        void (opener ? openOwnedTab(url, opener) : openTab(url)).catch(() => undefined);
      }

      return { action: 'deny' };
    });

    const pageChanged = () => {
      syncBounds();
      changed();
    };

    contents.on('did-start-loading', pageChanged);
    contents.on('dom-ready', () => {
      if (isWebUrl(contents.getURL())) {
        void showBrowserPointer(contents).catch(() => undefined);
      }
    });
    contents.on('did-stop-loading', () => {
      pendingUrls.delete(view);
      pageChanged();
    });
    contents.on('did-navigate', () => {
      favicons.delete(id);
      scales.delete(view);
      pageChanged();
    });
    contents.on('did-navigate-in-page', changed);
    contents.on('page-title-updated', changed);
    contents.on('page-favicon-updated', (_event, icons) => {
      const icon = icons.find(isWebUrl);

      if (icon) {
        favicons.set(id, icon);
        changed();
      }
    });
    select(id);

    return { id, view };
  }

  async function loadPage(view: WebContentsView, url: string) {
    pendingUrls.set(view, url);
    await view.webContents.loadURL(url);
  }

  async function openTab(input?: string) {
    const url = input ? webUrl(input) : undefined;
    const { id, view } = createTab();

    if (url) {
      await loadPage(view, url.href);
    }

    return id;
  }

  /** 打开归属某次 agent 运行的标签页，导航前即登记归属；导航失败时关闭它。 */
  async function openOwnedTab(href: string, owner: symbol) {
    const previous = activeId;
    const { id, view } = createTab(owner);

    try {
      await loadPage(view, href);
    } catch (error) {
      // 等待期间可能已被用户或运行结束关闭。
      if (tabs.has(id)) {
        // 失败页仍是活动页时才恢复原页；期间已切走则尊重当时的选择。
        const wasActive = activeId === id;
        close(id);

        if (wasActive && previous && tabs.has(previous)) {
          select(previous);
        }
      }

      throw error;
    }

    return id;
  }

  async function navigate(input: string, id?: string) {
    const url = webUrl(input);
    const view = lookup(id) ?? createTab().view;
    await loadPage(view, url.href);
  }

  function interactionTarget(tabId?: string) {
    const id = tabId ?? activeId;
    const view = id ? lookup(id) : undefined;

    if (!id || !view || !isWebUrl(view.webContents.getURL())) {
      throw new Error('请选择已经打开的网页。');
    }

    select(id);

    return { id, view, contents: view.webContents };
  }

  async function interact(input: BrowserInteraction, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { id, view, contents } = interactionTarget(input.tabId);
    const { width, height } = view.getBounds();

    if (width < 1 || height < 1) {
      throw new Error('网页预览尚未取得尺寸，请先打开浏览器页或画中画。');
    }

    const url = contents.getURL();
    const devtools = connectDebugger(contents);

    const metrics: { cssVisualViewport: { clientWidth: number; clientHeight: number } } =
      await devtools.sendCommand('Page.getLayoutMetrics');

    const viewport = metrics.cssVisualViewport;

    const point = {
      x: input.x * Math.max(0, viewport.clientWidth - 1),
      y: input.y * Math.max(0, viewport.clientHeight - 1),
    };

    const scale = scales.get(view) ?? 1;

    if (input.action === 'click') {
      await showBrowserPointer(contents, point).catch(() => undefined);
    }

    const currentBounds = view.getBounds();
    const isCurrentPage = !contents.isDestroyed() && contents.getURL() === url;
    const hasSameSize = currentBounds.width === width && currentBounds.height === height;

    if (activeId !== id || !isCurrentPage || !hasSameSize) {
      throw new Error('网页或预览大小已变化，请重新截图后再操作。');
    }

    signal?.throwIfAborted();
    await dispatchBrowserAction(devtools, input, { x: point.x * scale, y: point.y * scale });
  }

  /** 按明确的标签 ID 读取网页，由 agent 视图负责解析默认目标与归属。 */
  const pages = {
    async snapshot(id: string) {
      const contents = lookup(id)?.webContents;

      if (!contents || !isWebUrl(contents.getURL())) {
        return null;
      }

      const text: unknown = await contents.executeJavaScriptInIsolatedWorld(1001, [
        {
          code: `(() => {
          const body = (document.body?.innerText ?? '').slice(0, 10000);
          const links = Array.from(document.links).slice(0, 40).map(
            link => (link.innerText || link.getAttribute('aria-label') || '').trim().slice(0, 100) + ' ' + link.href.slice(0, 300)
          ).join('\\n');
          return body + '\\n\\n' + links;
        })()`,
        },
      ]);

      return {
        url: contents.getURL(),
        title: contents.getTitle(),
        text: typeof text === 'string' ? text.slice(0, 16000) : '',
      };
    },
    async screenshot(id: string) {
      const contents = lookup(id)?.webContents;

      if (!contents || !isWebUrl(contents.getURL())) {
        return null;
      }

      const previous = activeId;

      select(id);

      try {
        return await captureScreenshot(contents);
      } finally {
        if (previous && activeId === id && previous !== id && tabs.has(previous)) {
          select(previous);
        }
      }
    },
  };

  /**
   * 为一次 agent 运行创建独立的浏览器视图。
   *
   * 省略 tabId 时指向本次运行的默认标签页，而不是执行当下的活动页；
   * 其他运行打开的标签页对本次运行不可见。
   */
  function agent() {
    const owner = Symbol('agent-run');
    /** 本次运行的默认标签页；为 null 表示曾经选定但已被关闭。 */
    let current: string | null | undefined;

    function usable(id: string) {
      const tabOwner = owners.get(id);

      return tabs.has(id) && (tabOwner === undefined || tabOwner === owner);
    }

    function defaultTarget() {
      if (current === undefined) {
        // 尚未选定标签页时沿用用户正在查看的网页，但不借用其他运行的标签页。
        if (activeId && usable(activeId)) {
          current = activeId;
        }

        return current;
      }

      if (current && !usable(current)) {
        // 默认页关闭后不改落到其他网页，需重新 open 或 switch。
        current = null;
      }

      return current ?? undefined;
    }

    function target(id?: string) {
      if (id === undefined) {
        return defaultTarget();
      }

      if (!usable(id)) {
        throw new Error('网页标签页不存在。');
      }

      return id;
    }

    function required(id?: string) {
      const resolved = target(id);

      if (!resolved) {
        throw new Error(
          current === null
            ? '默认网页已关闭，请用 open 打开或用 switch 选择标签页。'
            : '请先用 open 打开网页。',
        );
      }

      return resolved;
    }

    async function open(url: string) {
      const id = await openOwnedTab(agentUrl(url), owner);
      current = id;

      return id;
    }

    const webContents: BrowserContents = {
      list() {
        const { tabs: all } = list();

        return { activeId: defaultTarget() ?? null, tabs: all.filter(tab => usable(tab.id)) };
      },
      open,
      select(id) {
        select(required(id));
        current = id;
      },
      async navigate(url, id) {
        const resolved = target(id);

        if (!resolved) {
          if (current === null) {
            required();
          }

          await open(url);

          return;
        }

        current = resolved;
        await navigate(agentUrl(url), resolved);
      },
      async snapshot(id) {
        const resolved = target(id);

        return resolved ? pages.snapshot(resolved) : null;
      },
      async screenshot(id) {
        const resolved = target(id);

        return resolved ? pages.screenshot(resolved) : null;
      },
      interact: (input, signal) => interact({ ...input, tabId: required(input.tabId) }, signal),
      close(id) {
        const resolved = required(id);

        if (id === undefined && owners.get(resolved) !== owner) {
          throw new Error('关闭用户的网页需要提供 tabId。');
        }

        close(resolved);
      },
    };

    return {
      webContents,
      /** 关闭本次运行打开且仍存在的标签页。 */
      release() {
        // Map 在遍历中删除当前项是安全的。
        for (const [id, tabOwner] of owners) {
          if (tabOwner === owner) {
            close(id);
          }
        }
      },
    };
  }

  return {
    agent,
    navigate,
    openTab,
    select,
    close,
    async *watch(signal?: AbortSignal) {
      const updates = on(events, 'change', { signal, close: ['dispose'] });

      try {
        yield state();

        for await (const _ of updates) {
          yield state();
        }
      } finally {
        await updates.return?.();
      }
    },
    setBounds(next: Rectangle | undefined, pictureInPicture: boolean) {
      bounds = next;
      syncBounds();
      trackPointer(Boolean(foreground && next && pictureInPicture));
    },
    setForeground(next: boolean) {
      foreground = next;
      bounds = undefined;
      syncBounds();
      trackPointer(false);
    },
    resize: syncBounds,
    blur: () => setPointerInside(false),
    /** 静音设置变化后同步到所有已打开的标签页。 */
    applyMuted() {
      for (const view of tabs.values()) {
        view.webContents.setAudioMuted(muted());
      }

      changed();
    },
    closePlatform(platform: LivePlatform) {
      for (const [id, view] of tabs) {
        const urls = [view.webContents.getURL(), pendingUrls.get(view)];

        if (urls.some(url => url && platformForHost(URL.parse(url)?.hostname ?? '') === platform)) {
          close(id);
        }
      }
    },
    dispose() {
      disposed = true;
      events.emit('dispose');
      trackPointer(false);

      for (const id of tabs.keys()) {
        close(id);
      }
    },
    back() {
      const history = lookup()?.webContents.navigationHistory;

      if (history?.canGoBack()) {
        history.goBack();
      }
    },
    forward() {
      const history = lookup()?.webContents.navigationHistory;

      if (history?.canGoForward()) {
        history.goForward();
      }
    },
    reload() {
      lookup()?.webContents.reload();
    },
  };
}

export type WorkspaceBrowser = ReturnType<typeof createWorkspaceBrowser>;

export function createWorkspaceBrowsers(window: BrowserWindow, options: { muted: () => boolean }) {
  const instances = new Map<string, WorkspaceBrowser>();
  let activeId: string | undefined;

  function get(id: string) {
    const existing = instances.get(id);

    if (existing) {
      return existing;
    }

    const browser = createWorkspaceBrowser(window, id, options.muted);
    instances.set(id, browser);

    return browser;
  }

  function active() {
    return activeId ? instances.get(activeId) : undefined;
  }

  function remove(id: string) {
    instances.get(id)?.dispose();
    instances.delete(id);

    if (id === activeId) {
      activeId = undefined;
    }
  }

  window.on('resize', () => active()?.resize());
  window.on('blur', () => active()?.blur());

  return {
    get,
    activate(id: string) {
      const browser = get(id);

      if (id !== activeId) {
        active()?.setForeground(false);
        activeId = id;
        browser.setForeground(true);
      }

      return browser;
    },
    setBounds(id: string, bounds: Rectangle | undefined, pictureInPicture: boolean) {
      if (id === activeId) {
        active()?.setBounds(bounds, pictureInPicture);
      }
    },
    /** 所有工作区共用一个静音设置。 */
    applyMuted() {
      for (const browser of instances.values()) {
        browser.applyMuted();
      }
    },
    closePlatform(id: string, platform: LivePlatform) {
      instances.get(id)?.closePlatform(platform);
    },
    remove,
    dispose() {
      for (const id of instances.keys()) {
        remove(id);
      }
    },
  };
}

async function dispatchBrowserAction(
  devtools: WebContents['debugger'],
  input: BrowserInteraction,
  point: { x: number; y: number },
) {
  if (input.action === 'scroll') {
    await devtools.sendCommand('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...point,
      deltaX: input.deltaX,
      deltaY: input.deltaY,
    });

    return;
  }

  const click = { ...point, button: 'left', clickCount: 1 };
  await devtools.sendCommand('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...click,
    buttons: 1,
  });
  await devtools.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...click,
    buttons: 0,
  });
}
