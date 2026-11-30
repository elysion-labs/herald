import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

const electron = vi.hoisted(() => {
  interface Load {
    url: string;
    resolve(): void;
    reject(error: Error): void;
  }

  /** 待完成的导航，测试按需让其成功或失败。 */
  const loads: Load[] = [];

  class FakeContents {
    url = '';
    closed = false;

    on() {
      return this;
    }

    setWindowOpenHandler() {}

    getURL() {
      return this.url;
    }

    getTitle() {
      return `title ${this.url}`;
    }

    isLoading() {
      return false;
    }

    isDestroyed() {
      return this.closed;
    }

    close() {
      this.closed = true;
    }

    loadURL(url: string) {
      return new Promise<void>((resolve, reject) => {
        loads.push({
          url,
          resolve: () => {
            this.url = url;
            resolve();
          },
          reject,
        });
      });
    }

    executeJavaScriptInIsolatedWorld() {
      return Promise.resolve(`text of ${this.url}`);
    }

    enableDeviceEmulation() {}

    audioMuted = false;

    setAudioMuted(muted: boolean) {
      this.audioMuted = muted;
    }

    isCurrentlyAudible() {
      return false;
    }

    navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  }

  class WebContentsView {
    webContents = new FakeContents();
    visible = false;

    constructor(readonly options: { webPreferences: { session: unknown } }) {}

    setVisible(visible: boolean) {
      this.visible = visible;
    }

    getVisible() {
      return this.visible;
    }

    setBorderRadius() {}

    setBounds() {}

    getBounds() {
      return { x: 0, y: 0, width: 0, height: 0 };
    }
  }

  function fakeSession() {
    return {
      setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn(),
      getStoragePath: () => null,
      on: vi.fn(),
      webRequest: { onBeforeRequest: vi.fn() },
    };
  }

  const sessions = new Map<string, ReturnType<typeof fakeSession>>();

  return {
    loads,
    sessions,
    module: {
      WebContentsView,
      session: {
        fromPartition(partition: string) {
          const browser = sessions.get(partition) ?? fakeSession();
          sessions.set(partition, browser);

          return browser;
        },
      },
      screen: {},
      nativeImage: {},
    },
  };
});

vi.mock('electron', () => electron.module);

const { createWorkspaceBrowsers } = await import('./browser.ts');

function setupBrowsers(muted = () => true) {
  const views = new Set<InstanceType<typeof electron.module.WebContentsView>>();

  const window = {
    contentView: {
      addChildView: (view: InstanceType<typeof electron.module.WebContentsView>) => views.add(view),
      removeChildView: (view: InstanceType<typeof electron.module.WebContentsView>) =>
        views.delete(view),
    },
    on() {},
    isDestroyed: () => false,
    getContentSize: () => [800, 600],
    isFocused: () => false,
  };

  return { browsers: createWorkspaceBrowsers(window as never, { muted }), views };
}

function setup() {
  return setupBrowsers().browsers.activate('workspace');
}

/** 让最早一个仍未完成的导航以给定结果结束。 */
async function settle(outcome: 'ok' | Error = 'ok') {
  const load = electron.loads.shift();

  if (!load) {
    throw new Error('没有待完成的导航');
  }

  if (outcome === 'ok') {
    load.resolve();
  } else {
    load.reject(outcome);
  }

  await Promise.resolve();
}

afterEach(() => {
  electron.loads.length = 0;
  electron.sessions.clear();
});

it('切换工作区只显示当前视图，隔离标签和助手工具，删除时释放原生视图', async () => {
  const { browsers, views } = setupBrowsers();
  const bounds = { x: 1, y: 1, width: 640, height: 360 };
  const a = browsers.activate('a');
  const openingA = a.openTab('https://www.bilibili.com/');
  await settle();
  const tabA = await openingA;
  const [viewA] = views;
  browsers.setBounds('a', bounds, false);
  expect(viewA.visible).toBe(true);
  expect(viewA.options.webPreferences.session).toBe(
    electron.sessions.get('persist:herald-workspace-a'),
  );

  const b = browsers.activate('b');
  const openingB = b.agent().webContents.open('https://www.douyin.com/');
  await settle();
  await openingB;
  const [, viewB] = views;
  browsers.setBounds('b', bounds, false);
  browsers.setBounds('a', bounds, false);
  expect(viewA.visible).toBe(false);
  expect(viewB.visible).toBe(true);
  expect(viewB.options.webPreferences.session).toBe(
    electron.sessions.get('persist:herald-workspace-b'),
  );
  await expect(b.agent().webContents.snapshot(tabA)).rejects.toThrow('网页标签页不存在');

  expect(browsers.activate('a')).toBe(a);
  browsers.setBounds('a', bounds, false);
  expect(a.agent().webContents.list().activeId).toBe(tabA);
  expect(viewA.visible).toBe(true);
  expect(viewB.visible).toBe(false);
  const watch = a.watch();
  await watch.next();
  browsers.remove('a');
  expect(viewA.webContents.closed).toBe(true);
  expect(viewB.webContents.closed).toBe(false);
  expect(views.has(viewA)).toBe(false);
  await expect(watch.next()).resolves.toMatchObject({ done: true });
  browsers.dispose();
});

it('新标签页按静音设置打开，切换设置后同步到所有工作区的标签', async () => {
  let muted = true;
  const { browsers, views } = setupBrowsers(() => muted);

  for (const id of ['a', 'b']) {
    const opening = browsers.activate(id).openTab('https://www.bilibili.com/');
    await settle();
    await opening;
  }

  expect([...views].map(view => view.webContents.audioMuted)).toEqual([true, true]);
  muted = false;
  browsers.applyMuted();
  expect([...views].map(view => view.webContents.audioMuted)).toEqual([false, false]);
  browsers.dispose();
});

it('退出平台时关闭本平台的浏览器标签，保留另一平台和其他网站', async () => {
  const { browsers, views } = setupBrowsers();
  const browser = browsers.activate('a');

  for (const url of [
    'https://www.bilibili.com/',
    'https://www.douyin.com/',
    'https://notbilibili.com/',
  ]) {
    const opening = browser.openTab(url);
    await settle();
    await opening;
  }

  const [bilibili, douyin, other] = views;
  browsers.closePlatform('a', 'bilibili');
  expect(bilibili.webContents.closed).toBe(true);
  expect([...views]).toEqual([douyin, other]);
  browsers.dispose();
});

describe('agent browser views', () => {
  it('keeps each run on its own tab when opens and reads interleave', async () => {
    const browser = setup();
    const a = browser.agent();
    const b = browser.agent();

    const openA = a.webContents.open('https://a.example/');
    await settle();
    const tabA = await openA;

    const openB = b.webContents.open('https://b.example/');
    await settle();
    const tabB = await openB;

    // B 的标签页现在是活动页，A 省略 tabId 仍应读到自己的页面。
    expect(browser.agent().webContents.list().activeId).toBeNull();
    await expect(a.webContents.snapshot()).resolves.toMatchObject({ url: 'https://a.example/' });
    await expect(b.webContents.snapshot()).resolves.toMatchObject({ url: 'https://b.example/' });
    expect(a.webContents.list()).toMatchObject({ activeId: tabA, tabs: [{ id: tabA }] });
    expect(() => a.webContents.select(tabB)).toThrow('网页标签页不存在');
    await expect(a.webContents.snapshot(tabB)).rejects.toThrow('网页标签页不存在');

    a.webContents.close();
    expect(b.webContents.list().tabs.map(tab => tab.id)).toEqual([tabB]);
    await expect(b.webContents.snapshot()).resolves.toMatchObject({ url: 'https://b.example/' });

    b.release();
    a.release();
  });

  it('does not fall back to an unrelated page after the default tab closes', async () => {
    const browser = setup();
    const userTab = browser.openTab();
    await userTab;
    const run = browser.agent();
    const opening = run.webContents.open('https://a.example/');
    await settle();
    const tab = await opening;

    browser.close(tab);
    await expect(run.webContents.snapshot()).resolves.toBeNull();
    expect(() => run.webContents.close()).toThrow('默认网页已关闭');
    await expect(run.webContents.navigate('https://b.example/')).rejects.toThrow('默认网页已关闭');
    expect(browser.agent().webContents.list().tabs).toHaveLength(1);
  });

  it('reads the user page until the run picks one, but never closes it implicitly', async () => {
    const browser = setup();
    const opening = browser.openTab('https://user.example/');
    await settle();
    const userTab = await opening;
    const run = browser.agent();

    await expect(run.webContents.snapshot()).resolves.toMatchObject({
      url: 'https://user.example/',
    });
    expect(() => run.webContents.close()).toThrow('需要提供 tabId');
    run.webContents.close(userTab);
    expect(browser.agent().webContents.list().tabs).toEqual([]);
  });

  it('closes only the tabs a run opened when it is released', async () => {
    const browser = setup();
    const opening = browser.openTab('https://user.example/');
    await settle();
    const userTab = await opening;
    const a = browser.agent();
    const b = browser.agent();
    const openA = a.webContents.open('https://a.example/');
    await settle();
    await openA;
    const openB = b.webContents.open('https://b.example/');
    await settle();
    const tabB = await openB;

    a.release();
    const remaining = browser.agent().webContents.list();
    expect(remaining.tabs.map(tab => tab.id)).toEqual([userTab]);
    expect(b.webContents.list().tabs.map(tab => tab.id)).toEqual([userTab, tabB]);
  });

  it('closes a failed agent tab and restores the page that was active', async () => {
    const browser = setup();
    const first = await browser.openTab();
    const second = await browser.openTab();
    browser.select(first);

    const opening = browser.agent().webContents.open('https://broken.example/');
    await settle(new Error('ERR_NAME_NOT_RESOLVED'));
    await expect(opening).rejects.toThrow('ERR_NAME_NOT_RESOLVED');

    expect(await current(browser)).toMatchObject({
      activeId: first,
      tabs: [{ id: first }, { id: second }],
    });
  });

  it('keeps a tab the user switched to while the failed load was pending', async () => {
    const browser = setup();
    const first = await browser.openTab();
    const second = await browser.openTab();
    browser.select(first);

    const opening = browser.agent().webContents.open('https://broken.example/');
    browser.select(second);
    await settle(new Error('ERR_CONNECTION_REFUSED'));
    await expect(opening).rejects.toThrow('ERR_CONNECTION_REFUSED');

    expect(await current(browser)).toMatchObject({
      activeId: second,
      tabs: [{ id: first }, { id: second }],
    });
  });

  it('leaves another run tab active when a concurrent open fails', async () => {
    const browser = setup();
    const user = await browser.openTab();
    const a = browser.agent();
    const b = browser.agent();

    const openA = a.webContents.open('https://broken.example/');
    const openB = b.webContents.open('https://b.example/');
    await settle(new Error('ERR_TIMED_OUT'));
    await expect(openA).rejects.toThrow('ERR_TIMED_OUT');
    await settle();
    const tabB = await openB;

    expect(await current(browser)).toMatchObject({
      activeId: tabB,
      tabs: [{ id: user }, { id: tabB }],
    });
    await expect(b.webContents.snapshot()).resolves.toMatchObject({ url: 'https://b.example/' });
    await expect(a.webContents.snapshot()).resolves.toBeNull();
  });
});

/** 用户界面看到的标签页列表与活动页。 */
async function current(browser: ReturnType<typeof setup>) {
  const updates = browser.watch();
  const { value } = await updates.next();
  await updates.return(undefined);

  return value;
}
