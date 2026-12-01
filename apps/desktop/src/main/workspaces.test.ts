import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { freshDanmaku } from '@herald/danmaku';
import { adapters } from '@herald/live';
import type { LiveActivity, LivePlatform } from '@herald/live';
import {
  createAssistantSettingsFile,
  defaultAssistantSettings,
} from '@herald/live-assistant/settings';
import { createRouterClient, ORPCError } from '@orpc/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import { platformLogin, workspacePartition } from '../shared/platforms.ts';
import { createLiveSessions } from './live-sessions.ts';
import { attachLoginPortals } from './login.ts';
import { readLiveCookies } from './platform-accounts.ts';
import { createRouter } from './router.ts';
import { createVoiceModels } from './voice-models.ts';
import { clearPlatformAccount, workspaceSession } from './workspace-session.ts';
import { openWorkspaces } from './workspaces.ts';

const { fromPartition, showOpenDialog, showSaveDialog } = vi.hoisted(() => ({
  fromPartition: vi.fn<(partition: string) => ReturnType<typeof accountSession>>(),
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getAppPath: () => fileURLToPath(new URL('../../', import.meta.url)) },
  dialog: { showOpenDialog, showSaveDialog },
  safeStorage: {},
  session: { fromPartition },
  shell: {},
  webContents: { getAllWebContents: () => [] },
}));

function accountSession(bilibili?: string, douyin?: string, storagePath: string | null = null) {
  let cookies = [
    { name: 'SESSDATA', value: bilibili, domain: '.bilibili.com' },
    { name: 'sessionid', value: douyin, domain: '.douyin.com' },
    { name: 'guest', value: 'B 站 CDN', domain: 'i0.hdslb.com' },
    { name: 'guest', value: '抖音分享', domain: '.iesdouyin.com' },
    { name: 'other', value: '其他网站', domain: '.notbilibili.com' },
  ].filter(cookie => cookie.value !== undefined);

  return {
    cookies: {
      get: vi.fn(async ({ url }: { url?: string } = {}) => {
        if (!url) {
          return cookies;
        }

        const host = new URL(url).hostname;

        return cookies.filter(({ domain }) => {
          const suffix = domain.replace(/^\./, '');

          return host === suffix || host.endsWith(`.${suffix}`);
        });
      }),
      flushStore: vi.fn(async () => {}),
    },
    clearData: vi.fn(async (options?: { origins?: string[] }) => {
      const registrable = (host: string) => host.split('.').slice(-2).join('.');
      const targets = options?.origins?.map(url => registrable(new URL(url).hostname));
      cookies = targets
        ? cookies.filter(({ domain }) => !targets.includes(registrable(domain)))
        : [];
    }),
    clearStorageData: vi.fn(async (_options: { origin: string; storages: string[] }) => {}),
    fetch: vi.fn(async (url: string) =>
      Response.json(
        url.includes('bilibili.com')
          ? { code: 0, data: { isLogin: true, uname: bilibili } }
          : { message: 'success', data: { nickname: douyin } },
      ),
    ),
    getStoragePath: () => storagePath,
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    on: vi.fn(),
    webRequest: {
      onBeforeRequest:
        vi.fn<
          (
            filter: { urls: string[] },
            listener: (
              request: { url: string },
              callback: (response: { cancel?: boolean }) => void,
            ) => void,
          ) => void
        >(),
    },
  };
}

function browserManager() {
  return {
    get: () => ({ agent: () => ({ webContents: {}, release() {} }) }),
    dispose: vi.fn(),
    remove: vi.fn(),
    closePlatform: vi.fn(),
  };
}

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'herald-workspaces-'));
  const registry = openWorkspaces(directory);

  const browser = browserManager();

  const { router, dispose } = createRouter(
    registry,
    browser as unknown as Parameters<typeof createRouter>[1],
    {} as Parameters<typeof createRouter>[2],
    createVoiceModels(directory),
    { startup: vi.fn(), check: vi.fn(), skip: registry.settings.skipVersion },
  );

  const rpc = createRouterClient(router);

  return {
    registry,
    rpc,
    browser,
    directory,
    close(this: void) {
      dispose();
      registry.dispose();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

beforeEach(() => fromPartition.mockReset().mockImplementation(() => accountSession()));
afterEach(() => vi.restoreAllMocks());

describe('工作区', () => {
  it('经文件对话框导出和预览，仅在确认时写入选定的工作区', async () => {
    const { registry, rpc, directory, close } = setup();
    const [first] = registry.list();
    const second = registry.create('其他工作区');
    const input = { workspaceId: first.id };
    const path = join(directory, 'assistant-settings.json');

    try {
      showSaveDialog.mockResolvedValueOnce({ canceled: true });
      await expect(rpc.assistant.exportSettings(input)).resolves.toBe(false);
      showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
      await expect(rpc.assistant.previewSettingsImport(input)).resolves.toBeNull();

      await rpc.assistant.saveSettings({
        ...input,
        settings: { heat: { enabled: false }, voice: { autoThink: false } },
      });
      showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: path });
      await expect(rpc.assistant.exportSettings(input)).resolves.toBe(true);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
        app: 'herald',
        kind: 'assistant-settings',
        version: 1,
        settings: {
          ...defaultAssistantSettings,
          heat: { ...defaultAssistantSettings.heat, enabled: false },
          voice: { inject: true, autoThink: false },
        },
      });

      writeFileSync(
        path,
        JSON.stringify({
          ...createAssistantSettingsFile(defaultAssistantSettings),
          settings: { gifts: { minValue: 40 } },
        }),
      );
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [path] });
      const preview = (await rpc.assistant.previewSettingsImport(input))!;

      expect(preview.changes).toEqual([
        { field: 'voice.autoThink', before: false, after: true },
        { field: 'gifts.minValue', before: 10, after: 40 },
        { field: 'heat.enabled', before: false, after: true },
      ]);
      await expect(rpc.assistant.settings(input)).resolves.toMatchObject({
        gifts: { minValue: 10 },
      });

      await rpc.assistant.saveSettings({ ...input, settings: { cooldownSeconds: 90 } });
      await expect(
        rpc.assistant.applySettingsImport({ ...input, ...preview }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
      });

      const { current, settings } = (await rpc.assistant.previewSettingsImport(input))!;
      await expect(
        rpc.assistant.applySettingsImport({ ...input, current, settings }),
      ).resolves.toEqual(settings);
      await expect(rpc.assistant.settings({ workspaceId: second.id })).resolves.toEqual(
        defaultAssistantSettings,
      );
    } finally {
      close();
    }
  });

  it('转写注入和句尾思考可以分别保存，且只影响当前工作区', async () => {
    const { rpc, directory, close } = setup();

    try {
      const [current] = await rpc.workspaces.list();
      const other = await rpc.workspaces.create({ name: '另一个工作区' });
      const first = { workspaceId: current.id };

      const db = new DatabaseSync(join(directory, 'herald.sqlite'));

      try {
        db.prepare(
          "UPDATE workspaces SET assistant = json_remove(assistant, '$.voice') WHERE id = ?",
        ).run(current.id);
      } finally {
        db.close();
      }

      expect((await rpc.assistant.settings(first)).voice).toEqual({
        inject: true,
        autoThink: true,
      });
      await rpc.assistant.saveSettings({ ...first, settings: { voice: { inject: false } } });
      await rpc.assistant.saveSettings({ ...first, settings: { voice: { autoThink: false } } });
      expect((await rpc.assistant.settings(first)).voice).toEqual({
        inject: false,
        autoThink: false,
      });
      expect((await rpc.assistant.settings({ workspaceId: other.id })).voice).toEqual({
        inject: true,
        autoThink: true,
      });
    } finally {
      close();
    }
  });

  it('广播当前工作区的设置变更，并可单独撤销 Agent 改过的字段', async () => {
    const { registry, rpc, close } = setup();
    const [first] = registry.list();
    const second = registry.create('其他工作区');
    const workspace = registry.get(first.id);
    const conversation = workspace.create();
    const input = { workspaceId: first.id };
    const watch = await rpc.assistant.watchSettings(input);

    try {
      expect((await watch.next()).value).toEqual(defaultAssistantSettings);
      expect(() =>
        workspace.updateAssistantSettings(registry.get(second.id).create().id, {
          silence: { seconds: 600 },
        }),
      ).toThrow('找不到会话');

      const { changeId, changes } = workspace.updateAssistantSettings(conversation.id, {
        silence: { seconds: 180 },
        voice: { inject: false },
      });

      expect(changeId).toBeTruthy();
      expect(changes).toContainEqual({ field: 'voice.inject', before: true, after: false });
      expect((await watch.next()).value).toMatchObject({
        silence: { seconds: 180 },
        voice: { inject: false, autoThink: true },
      });

      const change = { ...input, changeId: changeId! };
      const foreignChange = { workspaceId: second.id, changeId: change.changeId };

      await expect(rpc.assistant.settingsChangeStatus(foreignChange)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(rpc.assistant.undoSettingsChange(foreignChange)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(rpc.assistant.settings(foreignChange)).resolves.toEqual(
        defaultAssistantSettings,
      );
      await expect(rpc.assistant.settingsChangeStatus(change)).resolves.toEqual({ undone: false });

      await rpc.assistant.saveSettings({
        ...input,
        settings: { silence: { seconds: 300, enabled: false }, voice: { autoThink: false } },
      });
      expect((await watch.next()).value).toMatchObject({
        silence: { seconds: 300, enabled: false },
      });
      await expect(rpc.assistant.undoSettingsChange(change)).resolves.toEqual({
        undone: true,
        overwritten: ['silence.seconds'],
      });
      expect((await watch.next()).value).toMatchObject({
        silence: { seconds: 120, enabled: false },
        voice: { inject: true, autoThink: false },
      });
      await expect(rpc.assistant.settingsChangeStatus(change)).resolves.toEqual({ undone: true });

      await rpc.assistant.saveSettings({ ...input, settings: { silence: { seconds: 600 } } });
      await rpc.assistant.undoSettingsChange(change);
      await expect(rpc.assistant.settings(input)).resolves.toMatchObject({
        silence: { seconds: 600 },
      });
    } finally {
      await watch.return?.();
      close();
    }
  });

  it('提示音设置默认仅直播提醒，保存后重开应用仍生效', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'herald-notifications-'));

    try {
      const registry = openWorkspaces(directory);
      const browser = browserManager();

      const { router, dispose } = createRouter(
        registry,
        browser as unknown as Parameters<typeof createRouter>[1],
        {} as Parameters<typeof createRouter>[2],
        createVoiceModels(directory),
        { startup: vi.fn(), check: vi.fn(), skip: registry.settings.skipVersion },
      );

      const rpc = createRouterClient(router);

      try {
        expect(await rpc.settings.notifications()).toEqual({ sound: 'live' });
        expect(await rpc.settings.saveNotifications({ sound: 'all' })).toEqual({ sound: 'all' });
      } finally {
        dispose();
        registry.dispose();
      }

      const reopened = openWorkspaces(directory);

      try {
        expect(reopened.settings.notifications()).toEqual({ sound: 'all' });
      } finally {
        reopened.dispose();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('窗口设置更新保留未修改的字段', async () => {
    const { registry, rpc, close } = setup();

    try {
      expect(await rpc.settings.window()).toEqual({ closeToTray: true, remindOnClose: true });
      registry.settings.saveWindow({ remindOnClose: false });
      expect(await rpc.settings.saveWindow({ closeToTray: false })).toEqual({
        closeToTray: false,
        remindOnClose: false,
      });
      expect(await rpc.settings.saveWindow({ remindOnClose: true })).toEqual({
        closeToTray: false,
        remindOnClose: true,
      });
    } finally {
      close();
    }
  });

  it('重开应用后仍记得每个跳过的版本', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'herald-updates-'));

    try {
      const registry = openWorkspaces(directory);

      try {
        registry.settings.skipVersion('0.1.0-beta.1');
        registry.settings.skipVersion('0.1.0-beta.2');
        registry.settings.skipVersion('0.1.0-beta.1');
      } finally {
        registry.dispose();
      }

      const reopened = openWorkspaces(directory);

      try {
        expect(reopened.settings.skippedVersions()).toEqual(['0.1.0-beta.1', '0.1.0-beta.2']);
      } finally {
        reopened.dispose();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('启动时恢复未提交的删除并清理已删除的目录及登录数据', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'herald-workspaces-'));
    const registry = openWorkspaces(directory);
    const [workspace] = registry.list();
    const path = join(directory, 'workspaces', workspace.id);
    const orphanId = randomUUID();
    const orphan = join(directory, 'workspaces', `${orphanId}.removed`);
    registry.dispose();

    try {
      renameSync(path, `${path}.removed`);
      mkdirSync(orphan);
      const reopened = openWorkspaces(directory);

      try {
        expect(reopened.list()).toEqual([workspace]);
        expect(existsSync(path)).toBe(true);
        await vi.waitFor(() => expect(existsSync(orphan)).toBe(false));
        expect(fromPartition.mock.calls.flat()).toEqual([workspacePartition(orphanId)]);
      } finally {
        reopened.dispose();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('登录页和账号共用工作区分区，退出 B 站只清理 B 站及其相关域名', async () => {
    const { rpc, browser, close } = setup();

    try {
      const [a] = await rpc.workspaces.list();
      const b = await rpc.workspaces.create({ name: '工作区 B' });
      const sessionA = accountSession('账号 A', '抖音 A');
      const sessionB = accountSession('账号 B');

      const sessions = new Map([
        [workspacePartition(a.id), sessionA],
        [workspacePartition(b.id), sessionB],
      ]);

      fromPartition.mockImplementation(partition => sessions.get(partition) ?? accountSession());

      const contents = new EventEmitter();
      attachLoginPortals(contents as unknown as Electron.WebContents, () => [a, b]);

      for (const portal of Object.values(platformLogin)) {
        const event = { preventDefault: vi.fn() };
        const preferences: Electron.WebPreferences = {};
        contents.emit('will-attach-webview', event, preferences, {
          src: portal.url,
          partition: workspacePartition(a.id),
        });
        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(preferences.session).toBe(sessionA);
      }

      const inputA = { workspaceId: a.id, platform: 'bilibili' } as const;
      const inputDouyin = { workspaceId: a.id, platform: 'douyin' } as const;
      const inputB = { ...inputA, workspaceId: b.id };

      await expect(rpc.platforms.account(inputA)).resolves.toMatchObject({
        status: 'signed-in',
        name: '账号 A',
      });
      await expect(rpc.platforms.account(inputDouyin)).resolves.toMatchObject({
        status: 'signed-in',
        name: '抖音 A',
      });
      await expect(rpc.platforms.account(inputB)).resolves.toMatchObject({
        status: 'signed-in',
        name: '账号 B',
      });
      await expect(readLiveCookies(a.id, 'bilibili')).resolves.toBe('SESSDATA=账号 A');
      await expect(readLiveCookies(a.id, 'douyin')).resolves.toBe('sessionid=抖音 A');
      expect(sessionA.setPermissionCheckHandler).toHaveBeenCalledOnce();
      expect(sessionA.on).toHaveBeenCalledExactlyOnceWith('will-download', expect.any(Function));

      await rpc.platforms.signOut(inputA);
      expect(browser.closePlatform).toHaveBeenCalledWith(a.id, 'bilibili');
      await expect(rpc.platforms.account(inputA)).resolves.toEqual({ status: 'signed-out' });
      await expect(readLiveCookies(a.id, 'bilibili')).resolves.toBeNull();
      await expect(readLiveCookies(a.id, 'douyin')).resolves.toBe('sessionid=抖音 A');
      expect((await sessionA.cookies.get()).map(cookie => cookie.domain)).toEqual([
        '.douyin.com',
        '.iesdouyin.com',
        '.notbilibili.com',
      ]);
      const clearedOrigins = sessionA.clearData.mock.calls[0][0]?.origins;
      expect(clearedOrigins).toContain('https://i0.hdslb.com');
      expect(clearedOrigins).not.toContain('https://notbilibili.com');
      expect(clearedOrigins).not.toContain('https://douyin.com');

      await rpc.workspaces.remove({ workspaceId: a.id });
      expect(browser.remove).toHaveBeenCalledWith(a.id);
      expect(sessionA.clearData).toHaveBeenLastCalledWith();
      expect(sessionA.cookies.flushStore).toHaveBeenCalledTimes(2);
      expect(sessionB.clearData).not.toHaveBeenCalled();
      await expect(rpc.platforms.account(inputA)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(readLiveCookies(b.id, 'bilibili')).resolves.toBe('SESSDATA=账号 B');
    } finally {
      close();
    }
  });

  it('清理重启前访问过且没有 Cookie 的抖音子域站点存储', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'herald-platform-origins-'));
    const id = randomUUID();
    const origin = 'https://login.iesdouyin.com:8443';

    try {
      const before = accountSession(undefined, undefined, directory);
      fromPartition.mockReturnValue(before);
      workspaceSession(id);
      const [, observe] = before.webRequest.onBeforeRequest.mock.calls[0];
      const respond = vi.fn();
      observe({ url: `${origin}/signin` }, respond);
      observe({ url: 'https://bilibili.com.example/settings' }, respond);

      const after = accountSession(undefined, undefined, directory);
      fromPartition.mockReturnValue(after);
      await clearPlatformAccount(id, 'douyin');
      const origins = after.clearData.mock.calls[0][0]?.origins;
      expect(origins).toContain(origin);
      expect(origins).not.toContain('https://bilibili.com.example');
      expect(after.clearStorageData).toHaveBeenCalledWith({ origin, storages: ['cachestorage'] });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('从空库创建默认工作区，并隔离设置、会话和记忆 RPC', async () => {
    const { rpc, close } = setup();

    try {
      const [a] = await rpc.workspaces.list();
      const b = await rpc.workspaces.create({ name: '另一场直播' });
      const workspaceA = { workspaceId: a.id };
      const workspaceB = { workspaceId: b.id };

      expect(a.name).toBe('默认工作区');
      expect(await rpc.rooms.list(workspaceA)).toEqual([]);
      expect(await rpc.conversations.list(workspaceA)).toMatchObject([{ mode: 'assistant' }]);
      expect(await rpc.conversations.list(workspaceB)).toMatchObject([{ mode: 'assistant' }]);

      const { id } = await rpc.conversations.create(workspaceA);
      await expect(rpc.conversations.history({ ...workspaceB, id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(rpc.models.choice({ ...workspaceB, id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      await rpc.memory.save({ ...workspaceA, scope: 'shared', fact: '偏好', quote: '原话' });
      expect(await rpc.memory.list({ ...workspaceB, scope: 'shared' })).toEqual([]);
      await rpc.assistant.saveSettings({ ...workspaceA, settings: { cooldownSeconds: 100 } });
      expect(await rpc.assistant.settings(workspaceA)).toMatchObject({ cooldownSeconds: 100 });
      expect(await rpc.assistant.settings(workspaceB)).toMatchObject({ cooldownSeconds: 60 });
    } finally {
      close();
    }
  });

  it('删除普通会话，拒绝删除直播助手会话和其他工作区的会话', async () => {
    const { rpc, close } = setup();

    try {
      const [a] = await rpc.workspaces.list();
      const b = await rpc.workspaces.create({ name: '另一场直播' });
      const workspaceA = { workspaceId: a.id };
      const [assistant] = await rpc.conversations.list(workspaceA);
      const { id } = await rpc.conversations.create(workspaceA);

      await expect(rpc.conversations.remove({ workspaceId: b.id, id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(
        rpc.conversations.remove({ ...workspaceA, id: assistant.id }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

      await rpc.conversations.remove({ ...workspaceA, id });
      expect((await rpc.conversations.list(workspaceA)).map(item => item.id)).toEqual([
        assistant.id,
      ]);
      await expect(rpc.conversations.history({ ...workspaceA, id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    } finally {
      close();
    }
  });

  it('拒绝重复直播间，合并弹幕，同一助手会话结束后保存双平台快照', async () => {
    for (const adapter of Object.values(adapters)) {
      vi.spyOn(adapter, 'createChat').mockReturnValue({
        start: async () => undefined,
        state: () => 'connected',
        dispose: async () => undefined,
      });
    }

    vi.spyOn(adapters.bilibili, 'resolveRoomId').mockResolvedValue('10001');
    const { registry, rpc, close } = setup();

    try {
      const [a] = await rpc.workspaces.list();
      const b = await rpc.workspaces.create({ name: '第二工作区' });
      const workspaceA = { workspaceId: a.id };
      const workspaceB = { workspaceId: b.id };
      await rpc.workspaces.bindRoom({ ...workspaceA, platform: 'bilibili', room: '1' });
      await rpc.workspaces.bindRoom({ ...workspaceA, platform: 'douyin', room: '2' });
      await expect(
        rpc.workspaces.bindRoom({ ...workspaceB, platform: 'bilibili', room: '10001' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      const first = registry.get(a.id).danmaku;
      const second = registry.get(b.id).danmaku;
      const at = Date.now();

      const message = (evidenceId: string, platform: LivePlatform) => ({
        evidenceId,
        platform,
        receivedAt: at,
        roomId: '1',
        authorId: '123',
        authorName: '观众',
        text: evidenceId,
      });

      first.add(message('first', 'bilibili'));
      const platforms = ['bilibili', 'douyin'] as const;
      const initial = freshDanmaku(first, platforms, 0);
      first.add(message('second', 'douyin'));
      second.add(message('other', 'bilibili'));
      expect(freshDanmaku(first, platforms, initial.cursor)).toMatchObject({ count: 1 });
      expect(freshDanmaku(first, platforms, 0).text).toContain('"platform":"douyin"');
      expect(first.find('other')).toBeUndefined();
      expect(first.viewers({ platforms })).toHaveLength(2);

      await rpc.assistant.saveSettings({
        ...workspaceA,
        settings: {
          liveStart: { enabled: false },
          liveEnd: { enabled: false },
        },
      });
      const started = await rpc.live.start(workspaceA);
      expect(started?.livePlatforms).toEqual(platforms);
      first.add(message('still-buffered', 'bilibili'));
      await rpc.live.end(workspaceA);
      expect(await rpc.conversations.list(workspaceA)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: started?.id, mode: 'chat', livePlatforms: [...platforms] }),
          expect.objectContaining({ mode: 'assistant', liveStartedAt: null }),
        ]),
      );
      expect(await rpc.conversations.list(workspaceB)).toMatchObject([{ mode: 'assistant' }]);
      const rooms = await rpc.rooms.watch(workspaceA);
      await rooms.next();
      const disconnected = rooms.next();
      const reminders = await rpc.assistant.watch(workspaceA);
      const stopped = reminders.next();

      await rpc.workspaces.remove(workspaceA);
      await expect(disconnected).resolves.toMatchObject({ done: true });
      await expect(stopped).resolves.toMatchObject({ done: true });
      expect(await rpc.workspaces.list()).toEqual([b]);
      expect(await rpc.rooms.list(workspaceB)).toEqual([]);
    } finally {
      close();
    }
  });

  it.each(['彻底退出', '异常退出'] as const)('%s 后保留各工作区的场次且回到待开播', exit => {
    const directory = mkdtempSync(join(tmpdir(), 'herald-workspaces-'));
    let registry = openWorkspaces(directory);

    try {
      const [first] = registry.list();
      const second = registry.create('第二工作区');
      const idle = registry.create('待开播工作区');
      const idleId = registry.get(idle.id).assistantConversation()?.id;

      const started = [first, second].map(({ id }) => ({
        workspaceId: id,
        conversation: registry.get(id).beginLiveSession(['douyin']),
      }));

      if (exit === '彻底退出') {
        registry.endLiveSessions();
        expect(registry.get(first.id).assistantConversation()?.liveStartedAt).toBeNull();
        expect(registry.get(second.id).assistantConversation()?.liveStartedAt).toBeNull();
      }

      registry.dispose();
      registry = openWorkspaces(directory);

      for (const { workspaceId, conversation } of started) {
        const workspace = registry.get(workspaceId);
        const conversations = workspace.list();
        expect(conversations).toHaveLength(2);
        expect(workspace.assistantConversation()).toMatchObject({ liveStartedAt: null });
        expect(conversations.find(row => row.mode === 'chat')).toMatchObject({
          id: conversation?.id,
          liveStartedAt: conversation?.liveStartedAt,
          livePlatforms: ['douyin'],
        });
      }

      expect(registry.get(idle.id).list()).toMatchObject([{ id: idleId, mode: 'assistant' }]);
    } finally {
      registry.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('退出时停止尚在等待礼物答谢的手动下播流程', async () => {
    const { registry, close } = setup();

    try {
      const [first] = registry.list();
      const workspace = registry.get(first.id);
      workspace.beginLiveSession(['douyin']);

      let finishGifts!: () => void;

      const gifts = new Promise<void>(resolve => {
        finishGifts = resolve;
      });

      const run = vi.fn();
      const live = createLiveSessions(workspace, { run, flushGifts: () => gifts });
      const ending = live.end();

      live.dispose();
      registry.endLiveSessions();
      // 退出已经归档，等待答谢的流程恢复时不能再访问工作区。
      const archive = vi.spyOn(workspace, 'endLiveSession');
      finishGifts();

      await ending;
      expect(run).not.toHaveBeenCalled();
      expect(archive).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

  it('通过直播间 RPC 按时间合并礼物、醒目留言、上舰和弹幕', async () => {
    const chats = new Map(
      Object.values(adapters).map(adapter => [
        adapter.id,
        vi.spyOn(adapter, 'createChat').mockReturnValue({
          start: async () => undefined,
          state: () => 'connected',
          dispose: async () => undefined,
        }),
      ]),
    );

    vi.spyOn(adapters.bilibili, 'resolveRoomId').mockResolvedValue('10001');
    const { registry, rpc, close } = setup();

    try {
      const [workspace] = await rpc.workspaces.list();
      const input = { workspaceId: workspace.id };
      await rpc.workspaces.bindRoom({ ...input, platform: 'bilibili', room: '10001' });
      await rpc.workspaces.bindRoom({ ...input, platform: 'douyin', room: '2' });

      const bilibili = chats.get('bilibili')!.mock.calls[0][0];
      const douyin = chats.get('douyin')!.mock.calls[0][0];
      const rooms = registry.get(workspace.id).rooms;
      const onActivity = vi.fn();
      const onMessage = vi.fn();
      rooms.onActivity(onActivity);
      rooms.onMessage(onMessage);

      const viewer = { id: '123', name: '观众', badge: null, guardLevel: null, payLevel: null };
      const base = { platform: 'bilibili', roomId: bilibili.roomId, viewer } as const;

      const gift: LiveActivity = {
        ...base,
        kind: 'gift',
        key: 'gift',
        receivedAt: 3,
        giftName: '小花',
        count: 2,
        value: 1.5,
      };

      const superChat: LiveActivity = {
        ...base,
        kind: 'superChat',
        key: 'sc',
        receivedAt: 4,
        text: '直播加油',
        value: 30,
      };

      const guard: LiveActivity = {
        ...base,
        kind: 'guard',
        key: 'guard',
        receivedAt: 5,
        guardName: '舰长',
        value: 138,
      };

      const message = {
        ...base,
        sourceId: null,
        deduplicationKey: gift.key,
        authorId: viewer.id,
        authorName: viewer.name,
        text: '你好',
        receivedAt: 2,
      };

      const douyinGift: LiveActivity = {
        ...gift,
        platform: 'douyin',
        roomId: douyin.roomId,
        receivedAt: 1,
        value: null,
      };

      const entry: LiveActivity = { ...base, kind: 'entry', key: null, receivedAt: 6 };
      const follow: LiveActivity = { ...entry, kind: 'follow' };

      bilibili.onMessage(message);

      for (const activity of [gift, superChat, guard, entry]) {
        bilibili.onActivity?.(activity);
      }

      douyin.onActivity?.(douyinGift);

      const mixed = await rpc.rooms.watch(input);
      const filtered = await rpc.rooms.watch({ ...input, platform: 'bilibili' });
      const chat = { ...message, kind: 'message' };
      await expect(mixed.next()).resolves.toMatchObject({
        value: [douyinGift, chat, gift, superChat, guard],
      });
      await expect(filtered.next()).resolves.toMatchObject({
        value: [chat, gift, superChat, guard],
      });

      bilibili.onMessage(message);
      bilibili.onActivity?.(gift);
      bilibili.onActivity?.(follow);
      const nextDouyinGift = { ...douyinGift, key: null, receivedAt: 7 };
      const nextGuard = { ...guard, key: 'guard-2', receivedAt: 8 };
      douyin.onActivity?.(nextDouyinGift);
      bilibili.onActivity?.(nextGuard);
      await expect(mixed.next()).resolves.toMatchObject({ value: [nextDouyinGift] });
      await expect(filtered.next()).resolves.toMatchObject({ value: [nextGuard] });
      expect(rooms.status('bilibili')?.received).toBe(1);
      expect(onMessage).toHaveBeenCalledExactlyOnceWith({
        ...message,
        evidenceId: expect.any(String),
      });
      expect(onActivity.mock.calls.map(([activity]) => activity)).toEqual([
        gift,
        superChat,
        guard,
        entry,
        douyinGift,
        gift,
        follow,
        nextDouyinGift,
        nextGuard,
      ]);
      await mixed.return?.();
      await filtered.return?.();
    } finally {
      close();
    }
  });

  it('开播推荐和下播复盘失败时发送带触发原因的事件，场次仍会归档', async () => {
    vi.spyOn(adapters.douyin, 'createChat').mockReturnValue({
      start: async () => undefined,
      state: () => 'connected',
      dispose: async () => undefined,
    });

    const { registry, rpc, close } = setup();

    try {
      const [workspace] = await rpc.workspaces.list();
      const input = { workspaceId: workspace.id };
      await rpc.workspaces.bindRoom({ ...input, platform: 'douyin', room: '2' });

      vi.spyOn(registry.get(workspace.id), 'remind')
        .mockRejectedValueOnce(
          new ORPCError('PRECONDITION_FAILED', { message: '请在设置中配置模型凭证' }),
        )
        .mockRejectedValueOnce(new ORPCError('BAD_GATEWAY', { message: '模型调用失败' }));

      const stream = await rpc.assistant.watch(input);
      const start = stream.next();
      const conversation = await rpc.live.start(input);
      await expect(start).resolves.toMatchObject({
        value: { phase: 'start', trigger: { kind: 'liveStart' } },
      });
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          conversationId: conversation?.id,
          phase: 'done',
          delivered: false,
          trigger: { kind: 'liveStart' },
          error: '请在设置中配置模型凭证',
          errorCode: 'PRECONDITION_FAILED',
        },
      });

      const end = stream.next();
      await rpc.live.end(input);
      await expect(end).resolves.toMatchObject({
        value: { phase: 'start', trigger: { kind: 'liveEnd' } },
      });
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          conversationId: conversation?.id,
          phase: 'done',
          delivered: false,
          trigger: { kind: 'liveEnd' },
          error: '模型调用失败',
          errorCode: 'BAD_GATEWAY',
        },
      });
      expect(await rpc.conversations.list(input)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: conversation?.id, mode: 'chat' })]),
      );
    } finally {
      close();
    }
  });
});
