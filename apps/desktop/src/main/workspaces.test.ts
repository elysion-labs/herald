import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { freshDanmaku } from '@herald/danmaku';
import { adapters } from '@herald/live';
import type { LivePlatform } from '@herald/live';
import { createRouterClient, ORPCError } from '@orpc/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import { accountPartition } from '../shared/platforms.ts';
import { readLiveCookies } from './platform-accounts.ts';
import { createRouter } from './router.ts';
import { openWorkspaces } from './workspaces.ts';

const { fromPartition } = vi.hoisted(() => ({
  fromPartition: vi.fn<(partition: string) => ReturnType<typeof accountSession>>(),
}));

vi.mock('electron', () => ({
  app: { getAppPath: () => fileURLToPath(new URL('../../', import.meta.url)) },
  safeStorage: {},
  session: { fromPartition },
  shell: {},
  webContents: { getAllWebContents: () => [] },
}));

function accountSession(id?: string) {
  const get = vi.fn(async () => (id ? [{ name: 'SESSDATA', value: id }] : []));

  return {
    cookies: { get, flushStore: vi.fn(async () => {}) },
    clearData: vi.fn(async () => {
      get.mockResolvedValue([]);
    }),
    fetch: vi.fn(async () => Response.json({ code: 0, data: { isLogin: true, uname: id } })),
  };
}

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'herald-workspaces-'));
  const registry = openWorkspaces(directory);

  const browser = { agent: () => ({ webContents: {}, release() {} }) } as unknown as Parameters<
    typeof createRouter
  >[1];

  const { router, dispose } = createRouter(registry, browser);
  const rpc = createRouterClient(router);

  return {
    registry,
    rpc,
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
  it('提示音设置默认仅直播提醒，保存后重开应用仍生效', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'herald-notifications-'));

    try {
      const registry = openWorkspaces(directory);
      const browser = {} as Parameters<typeof createRouter>[1];
      const { router, dispose } = createRouter(registry, browser);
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
        expect(fromPartition.mock.calls.flat()).toEqual([
          accountPartition(orphanId, 'bilibili'),
          accountPartition(orphanId, 'douyin'),
        ]);
      } finally {
        reopened.dispose();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('按工作区和平台读取账号，退出或删除时只清理对应分区', async () => {
    const { rpc, close } = setup();

    try {
      const [a] = await rpc.workspaces.list();
      const b = await rpc.workspaces.create({ name: '工作区 B' });
      const aBilibili = accountSession('账号 A');
      const aDouyin = accountSession('抖音 A');
      const bBilibili = accountSession('账号 B');

      const sessions = new Map([
        [accountPartition(a.id, 'bilibili'), aBilibili],
        [accountPartition(a.id, 'douyin'), aDouyin],
        [accountPartition(b.id, 'bilibili'), bBilibili],
      ]);

      fromPartition.mockImplementation(partition => sessions.get(partition) ?? accountSession());
      const inputA = { workspaceId: a.id, platform: 'bilibili' } as const;
      const inputB = { ...inputA, workspaceId: b.id };

      await expect(rpc.platforms.account(inputA)).resolves.toMatchObject({
        status: 'signed-in',
        name: '账号 A',
      });
      await expect(rpc.platforms.account(inputB)).resolves.toMatchObject({
        status: 'signed-in',
        name: '账号 B',
      });
      await expect(readLiveCookies(a.id, 'bilibili')).resolves.toBe('SESSDATA=账号 A');
      await expect(readLiveCookies(b.id, 'bilibili')).resolves.toBe('SESSDATA=账号 B');
      await expect(readLiveCookies(a.id, 'douyin')).resolves.toBe('SESSDATA=抖音 A');

      await rpc.platforms.signOut(inputA);
      await expect(rpc.platforms.account(inputA)).resolves.toEqual({ status: 'signed-out' });
      await expect(readLiveCookies(a.id, 'bilibili')).resolves.toBeNull();
      expect(aBilibili.cookies.flushStore).toHaveBeenCalledOnce();
      expect(aDouyin.clearData).not.toHaveBeenCalled();

      await rpc.workspaces.remove({ workspaceId: a.id });
      expect(aBilibili.clearData).toHaveBeenCalledTimes(2);
      expect(aDouyin.clearData).toHaveBeenCalledOnce();
      expect(aDouyin.cookies.flushStore).toHaveBeenCalledOnce();
      expect(bBilibili.clearData).not.toHaveBeenCalled();
      await expect(rpc.platforms.account(inputA)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(readLiveCookies(b.id, 'bilibili')).resolves.toBe('SESSDATA=账号 B');
    } finally {
      close();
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
