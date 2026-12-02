import { randomUUID } from 'node:crypto';
import { EventEmitter, on } from 'node:events';
import { mkdir } from 'node:fs/promises';

import { adapters } from '@herald/live';
import type { LivePlatform } from '@herald/live';
import {
  assistantSettings,
  assistantSettingsUpdate,
  diffAssistantSettings,
} from '@herald/live-assistant/settings';
import { memoryKinds } from '@herald/memory-tool';
import { ORPCError, os } from '@orpc/server';
import { nativeTheme, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import { valid } from 'semver';
import { z } from 'zod';

import { agentSettings } from '../shared/agent-settings.ts';
import { attachment, maxAttachments } from '../shared/attachments.ts';
import { parseLiveRoom } from '../shared/live-room.ts';
import {
  chatModelChoice,
  customProviderInput,
  modelDiscovery,
  presetKeyInput,
  removeProviderInput,
} from '../shared/model-settings.ts';
import { notificationSettings } from '../shared/notification-settings.ts';
import { platforms } from '../shared/platforms.ts';
import { voiceChunkSize, voiceSettings } from '../shared/voice-settings.ts';
import { windowSettings } from '../shared/window-settings.ts';
import { themeSource } from './app-settings.ts';
import { exportAssistantSettings, readAssistantSettingsImport } from './assistant-settings-file.ts';
import type { createWorkspaceBrowsers } from './browser.ts';
import { getPlatformAccount, readLiveCookies } from './platform-accounts.ts';
import type { createUpdateChecker } from './update-checker.ts';
import { createVoiceCapture } from './voice-capture.ts';
import type { createVoiceModels } from './voice-models.ts';
import { createWorkspaceAssistant, withBrowserTools } from './workspace-assistants.ts';
import { clearPlatformAccount } from './workspace-session.ts';
import type { openWorkspace } from './workspace.ts';
import type { openWorkspaces } from './workspaces.ts';

const platform = z.enum(platforms);
const workspaceId = z.uuid();
const workspaceInput = z.object({ workspaceId });
const roomInput = workspaceInput.extend({ platform });
const bindingInput = roomInput.extend({ room: z.string().trim().min(1).max(512) });
const conversationInput = workspaceInput.extend({ id: z.uuid() });
const voiceToken = z.object({ token: z.uuid() });
const audioLength = Math.ceil((voiceChunkSize * Float32Array.BYTES_PER_ELEMENT) / 3) * 4;

const coordinate = z.number().int().min(0).max(16384);
const dimension = coordinate.min(1);
const viewerId = z.string().trim().min(1).max(128);
const memoryScope = z.enum(['shared', ...platforms]);
const memoryInput = workspaceInput.extend({ scope: memoryScope });
const workspaceName = z.string().trim().min(1).max(60);

const manualMemory = z
  .object({
    workspaceId,
    scope: memoryScope,
    viewerId: viewerId.optional(),
    kind: z.enum(memoryKinds).default('note'),
    fact: z.string().trim().min(1).max(500),
    quote: z.string().trim().min(1).max(1000),
  })
  .refine(
    input => (input.scope === 'shared') === !input.viewerId,
    '请选择与观众 UID 匹配的归档范围',
  );

type Workspace = ReturnType<typeof openWorkspace>;

async function resolveBinding(platform: LivePlatform, value: string, signal?: AbortSignal) {
  const room = parseLiveRoom(platform, value);

  if (!room) {
    throw new ORPCError('BAD_REQUEST', { message: '请输入当前平台的直播间号码或官方直播链接' });
  }

  const resolve = adapters[platform].resolveRoomId;

  if (!resolve) {
    return room;
  }

  const timeout = AbortSignal.timeout(8000);

  try {
    return await resolve(room, signal ? AbortSignal.any([signal, timeout]) : timeout);
  } catch (error) {
    throw new ORPCError('BAD_GATEWAY', {
      message: '无法确认直播间号码，请核对后重试',
      cause: error,
    });
  }
}

function changeBinding(workspace: Workspace, platform: LivePlatform, room: string | null) {
  const previous = workspace.rooms.status(platform)?.roomId ?? null;

  if (
    previous !== room &&
    (workspace.assistantConversation()?.liveStartedAt || workspace.isBusy())
  ) {
    throw new ORPCError('CONFLICT', { message: '请先下播并等待工作区会话结束，再修改绑定' });
  }

  return workspace.rooms.setBinding(platform, room);
}

export function createRouter(
  workspaces: ReturnType<typeof openWorkspaces>,
  browsers: ReturnType<typeof createWorkspaceBrowsers>,
  window: BrowserWindow,
  voiceModels: ReturnType<typeof createVoiceModels>,
  updates: ReturnType<typeof createUpdateChecker>,
) {
  const { models, settings, get } = workspaces;
  const assistants = new Map<string, ReturnType<typeof createWorkspaceAssistant>>();

  function attach(id: string) {
    const service = createWorkspaceAssistant(get(id), () => browsers.get(id));
    assistants.set(id, service);

    return service;
  }

  function service(id: string) {
    get(id);

    return assistants.get(id) ?? attach(id);
  }

  for (const { id } of workspaces.list()) {
    attach(id);
  }

  function browser(id: string) {
    get(id);

    return browsers.get(id);
  }

  const voice = createVoiceCapture(
    voiceModels,
    ({ workspaceId, id }) => {
      if (
        get(workspaceId).assistantConversation()?.id !== id ||
        service(workspaceId).live.isEnding()
      ) {
        throw new ORPCError('CONFLICT', { message: '只能在当前直播助手会话中收音' });
      }
    },
    ({ workspaceId, id }, result) => {
      get(workspaceId).addVoice(id, result.sentences);
      service(workspaceId).assistant.voice(id, result);
    },
    ({ workspaceId, id }) =>
      assistants.get(workspaceId)?.assistant.voice(id, { speaking: false, ended: false }),
  );

  function dispose() {
    voice.close();
    browsers.dispose();

    for (const { assistant, live } of assistants.values()) {
      live.dispose();
      assistant.dispose();
    }
  }

  const router = {
    workspaces: {
      list: os.handler(() => workspaces.list()),
      create: os.input(z.object({ name: workspaceName })).handler(({ input }) => {
        const row = workspaces.create(input.name);
        attach(row.id);

        return row;
      }),
      rename: os
        .input(workspaceInput.extend({ name: workspaceName }))
        .handler(({ input }) => workspaces.rename(input.workspaceId, input.name)),
      remove: os.input(workspaceInput).handler(async ({ input }) => {
        const id = input.workspaceId;

        if (service(id).live.isEnding()) {
          throw new ORPCError('CONFLICT', { message: '工作区正在下播复盘，请稍后再删除' });
        }

        const rows = await workspaces.remove(id, () => {
          browsers.remove(id);
          voice.closeWorkspace(id);
          assistants.get(id)?.assistant.dispose();
          assistants.delete(id);
        });

        for (const row of rows) {
          service(row.id);
        }

        return rows;
      }),
      bindRoom: os.input(bindingInput).handler(async ({ input, signal }) => {
        get(input.workspaceId);
        const room = await resolveBinding(input.platform, input.room, signal);

        return changeBinding(get(input.workspaceId), input.platform, room);
      }),
      unbindRoom: os
        .input(roomInput)
        .handler(({ input }) => changeBinding(get(input.workspaceId), input.platform, null)),
    },
    platforms: {
      account: os.input(roomInput).handler(({ input: { workspaceId, platform }, signal }) => {
        get(workspaceId);

        return getPlatformAccount(workspaceId, platform, signal);
      }),
      signOut: os.input(roomInput).handler(async ({ input: { workspaceId, platform } }) => {
        get(workspaceId);
        browsers.closePlatform(workspaceId, platform);
        await clearPlatformAccount(workspaceId, platform);
        get(workspaceId).rooms.connect(platform);
      }),
    },
    rooms: {
      status: os
        .input(roomInput)
        .handler(({ input }) => get(input.workspaceId).rooms.status(input.platform)),
      list: os.input(workspaceInput).handler(({ input }) => {
        const { rooms } = get(input.workspaceId);

        return rooms.boundPlatforms().flatMap(platform => {
          const room = rooms.status(platform);

          return room ? [{ ...room, platform }] : [];
        });
      }),
      watch: os
        .input(workspaceInput.extend({ platform: platform.optional() }))
        .handler(({ input, signal }) => get(input.workspaceId).rooms.watch(input.platform, signal)),
      profile: os.input(roomInput).handler(async ({ input, signal }) => {
        const { workspaceId, platform } = input;
        const room = get(workspaceId).rooms.status(platform);
        const adapter = adapters[platform];

        if (!room || !adapter.capabilities.roomProfile) {
          return null;
        }

        const cookie = await readLiveCookies(workspaceId, platform, signal).catch(() => null);

        return adapter.fetchRoomProfile(room.roomId, { cookie, signal });
      }),
      reconnect: os.input(roomInput).handler(({ input }) => {
        const { rooms } = get(input.workspaceId);
        rooms.connect(input.platform);

        return rooms.status(input.platform);
      }),
    },
    memory: {
      list: os
        .input(memoryInput)
        .handler(({ input }) => get(input.workspaceId).memory.list(input.scope)),
      search: os
        .input(
          memoryInput.extend({
            query: z.string().trim().max(240),
            viewerId: viewerId.optional(),
          }),
        )
        .handler(({ input }) =>
          get(input.workspaceId).memory.search(input.scope, input.query, input.viewerId),
        ),
      save: os
        .input(manualMemory)
        .handler(({ input: { workspaceId, scope, ...input } }) =>
          get(workspaceId).memory.save(scope, input, { type: 'manual', id: randomUUID() }),
        ),
      complete: os
        .input(memoryInput.extend({ id: z.uuid(), done: z.boolean() }))
        .handler(({ input }) =>
          get(input.workspaceId).memory.complete(input.scope, input.id, input.done),
        ),
      remove: os
        .input(memoryInput.extend({ id: z.uuid() }))
        .handler(({ input }) => get(input.workspaceId).memory.remove(input.scope, input.id)),
    },
    live: {
      capabilities: os.handler(() =>
        Object.values(adapters).map(({ id, label, capabilities }) => ({ id, label, capabilities })),
      ),
      start: os
        .input(workspaceInput)
        .handler(({ input }) => service(input.workspaceId).live.start()),
      end: os.input(workspaceInput).handler(({ input }) => {
        voice.closeWorkspace(input.workspaceId);

        return service(input.workspaceId).live.end();
      }),
    },
    assistant: {
      settings: os
        .input(workspaceInput)
        .handler(({ input }) => get(input.workspaceId).getAssistantSettings()),
      watchSettings: os
        .input(workspaceInput)
        .handler(({ input, signal }) => get(input.workspaceId).watchAssistantSettings(signal)),
      settingsChangeStatus: os
        .input(workspaceInput.extend({ changeId: z.uuid() }))
        .handler(({ input }) =>
          get(input.workspaceId).assistantSettingsChangeStatus(input.changeId),
        ),
      undoSettingsChange: os
        .input(workspaceInput.extend({ changeId: z.uuid() }))
        .handler(({ input }) => get(input.workspaceId).undoAssistantSettingsChange(input.changeId)),
      saveSettings: os
        .input(workspaceInput.extend({ settings: assistantSettingsUpdate }))
        .handler(({ input }) => get(input.workspaceId).saveAssistantSettings(input.settings)),
      exportSettings: os.input(workspaceInput).handler(({ input }) => {
        get(input.workspaceId);

        return exportAssistantSettings(window, () => get(input.workspaceId).getAssistantSettings());
      }),
      previewSettingsImport: os.input(workspaceInput).handler(async ({ input }) => {
        get(input.workspaceId);
        const settings = await readAssistantSettingsImport(window);

        if (!settings) {
          return null;
        }

        const current = get(input.workspaceId).getAssistantSettings();

        return { current, settings, changes: diffAssistantSettings(current, settings) };
      }),
      applySettingsImport: os
        .input(workspaceInput.extend({ current: assistantSettings, settings: assistantSettings }))
        .handler(({ input }) => {
          const workspace = get(input.workspaceId);

          if (diffAssistantSettings(input.current, workspace.getAssistantSettings()).length) {
            throw new ORPCError('CONFLICT', {
              message: '直播助手设置已发生变化，请重新导入并确认差异',
            });
          }

          return workspace.saveAssistantSettings(input.settings);
        }),
      watch: os
        .input(workspaceInput)
        .handler(({ input, signal }) => service(input.workspaceId).assistant.watch(signal)),
      typing: os.input(conversationInput).handler(({ input }) => {
        get(input.workspaceId).conversation(input.id);
        service(input.workspaceId).assistant.typing(input.id);
      }),
      feedback: os
        .input(
          workspaceInput.extend({
            conversationId: z.uuid(),
            summary: z.string().trim().min(1).max(300),
            verdict: z.enum(['adopt', 'ignore']),
          }),
        )
        .handler(({ input }) =>
          get(input.workspaceId).addFeedback(
            input.conversationId,
            `${input.verdict === 'adopt' ? '采纳了' : '忽略了'}「${input.summary}」`,
          ),
        ),
    },
    voiceModels: {
      status: os.handler(() => voiceModels.status()),
      directory: os.handler(() => voiceModels.root),
      openDirectory: os.handler(async () => {
        await mkdir(voiceModels.root, { recursive: true });
        const error = await shell.openPath(voiceModels.root);

        if (error) {
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            message: '无法打开语音模型目录',
            cause: error,
          });
        }
      }),
      download: os.handler(() => voiceModels.startDownload(settings.voice().downloadSource)),
      pause: os.handler(() => voiceModels.pause()),
      deleteDownload: os.handler(() => voiceModels.deleteDownload()),
      remove: os.handler(() => {
        if (voice.isActive()) {
          throw new ORPCError('CONFLICT', { message: '请先停止收音，再删除语音模型' });
        }

        return voiceModels.remove();
      }),
    },
    voice: {
      start: os
        .input(conversationInput)
        .handler(({ input, signal }) => voice.start(input, settings.voice().silenceMs, signal)),
      audio: os
        .input(voiceToken.extend({ pcm: z.base64().length(audioLength) }))
        .handler(({ input }) => voice.push(input.token, input.pcm)),
      stop: os.input(voiceToken).handler(({ input }) => voice.stop(input.token)),
      cancel: os.input(voiceToken).handler(({ input }) => voice.cancel(input.token)),
    },
    settings: {
      watchTheme: os.handler(async function* ({ signal }) {
        const updates = on(nativeTheme, 'updated', { signal });

        try {
          yield nativeTheme.shouldUseDarkColors;

          for await (const _ of updates) {
            yield nativeTheme.shouldUseDarkColors;
          }
        } finally {
          await updates.return?.();
        }
      }),
      saveTheme: os.input(themeSource).handler(({ input }) => {
        nativeTheme.themeSource = settings.saveTheme(input);

        return nativeTheme.shouldUseDarkColors;
      }),
      window: os.handler(() => settings.window()),
      saveWindow: os
        .input(windowSettings.partial())
        .handler(({ input }) => settings.saveWindow(input)),
      voice: os.handler(() => settings.voice()),
      saveVoice: os
        .input(voiceSettings.partial())
        .handler(({ input }) => settings.saveVoice(input)),
      notifications: os.handler(() => settings.notifications()),
      saveNotifications: os
        .input(notificationSettings.partial())
        .handler(({ input }) => settings.saveNotifications(input)),
      agent: os.handler(() => settings.agentState()),
      saveAgent: os
        .input(agentSettings.partial())
        .handler(({ input }) => settings.saveAgent(input)),
      openAgentDir: os.handler(() => settings.openAgentDir()),
    },
    app: {
      openExternal: os.input(z.httpUrl()).handler(({ input }) => shell.openExternal(input)),
    },
    updates: {
      startup: os.handler(() => updates.startup()),
      check: os.handler(() => updates.check()),
      skip: os
        .input(
          z.string().transform((input, context) => {
            const version = valid(input);

            if (!version) {
              context.addIssue({ code: 'custom', message: '无效的版本号' });

              return z.NEVER;
            }

            return version;
          }),
        )
        .handler(({ input }) => updates.skip(input)),
    },
    models: {
      state: os.handler(() => models.state()),
      saveKey: os.input(presetKeyInput).handler(({ input }) => models.saveKey(input)),
      saveCustom: os.input(customProviderInput).handler(({ input }) => models.saveCustom(input)),
      removeCustom: os
        .input(removeProviderInput)
        .handler(({ input }) => models.removeCustom(input)),
      discover: os.input(modelDiscovery).handler(({ input }) => models.discover(input)),
      choice: os.input(conversationInput).handler(({ input }) => {
        get(input.workspaceId).conversation(input.id);

        return models.choice(input.id);
      }),
      select: os
        .input(conversationInput.extend({ choice: chatModelChoice }))
        .handler(({ input }) => get(input.workspaceId).setModelChoice(input.id, input.choice)),
    },

    conversations: {
      watchRunEnds: os.handler(({ signal }) => workspaces.watchRunEnds(signal)),
      list: os.input(workspaceInput).handler(({ input }) => get(input.workspaceId).list()),
      create: os.input(workspaceInput).handler(({ input }) => get(input.workspaceId).create()),
      remove: os
        .input(conversationInput)
        .handler(({ input }) => get(input.workspaceId).remove(input.id)),
      history: os
        .input(conversationInput)
        .handler(({ input }) => get(input.workspaceId).history(input.id)),
      usage: os
        .input(conversationInput)
        .handler(({ input }) => get(input.workspaceId).usage(input.id)),
      compact: os
        .input(conversationInput)
        .handler(({ input }) => get(input.workspaceId).compact(input.id)),
      send: os
        .input(
          z
            .object({
              workspaceId,
              id: z.uuid(),
              text: z.string().trim().max(16000),
              attachments: z.array(attachment).max(maxAttachments).default([]),
            })
            .refine(input => input.text || input.attachments.length, '消息不能为空'),
        )
        .handler(async function* ({ input, signal }) {
          const workspace = get(input.workspaceId);
          type Turns = Parameters<Parameters<typeof workspace.send>[3]>[0];
          type Update = { turns: Turns } | { done: true; error?: Error };
          const emitter = new EventEmitter();
          const updates = on(emitter, 'reply', { signal });
          const publish = (update: Update) => emitter.emit('reply', update);
          void withBrowserTools(browser(input.workspaceId), tools =>
            workspace.send(input.id, input, tools, turns => publish({ turns })),
          ).then(
            () => publish({ done: true }),
            (error: unknown) =>
              publish({
                done: true,
                error: error instanceof Error ? error : new Error('聊天请求失败'),
              }),
          );

          try {
            for await (const [update] of updates as AsyncIterableIterator<[Update]>) {
              if ('done' in update) {
                if (update.error) {
                  throw update.error;
                }

                return;
              }

              yield update.turns;
            }
          } finally {
            await updates.return?.();
          }
        }),
    },
    browser: {
      navigate: os
        .input(workspaceInput.extend({ url: z.string().max(4096), tabId: z.uuid().optional() }))
        .handler(async ({ input }) => {
          const workspaceBrowser = browser(input.workspaceId);

          try {
            await workspaceBrowser.navigate(input.url, input.tabId);
          } catch (error) {
            if (error instanceof TypeError) {
              throw new ORPCError('BAD_REQUEST', { message: error.message, cause: error });
            }

            throw new ORPCError('BAD_GATEWAY', {
              message: '无法打开网页，请检查网址和网络连接后重试。',
              cause: error,
            });
          }
        }),
      openTab: os
        .input(workspaceInput.extend({ url: z.string().max(4096).optional() }))
        .handler(({ input }) => browser(input.workspaceId).openTab(input.url)),
      selectTab: os
        .input(workspaceInput.extend({ tabId: z.uuid() }))
        .handler(({ input }) => browser(input.workspaceId).select(input.tabId)),
      watch: os.input(workspaceInput).handler(({ input, signal }) => {
        get(input.workspaceId);

        return browsers.activate(input.workspaceId).watch(signal);
      }),
      setBounds: os
        .input(
          workspaceInput.extend({
            frame: z
              .object({ x: coordinate, y: coordinate, width: dimension, height: dimension })
              .nullable(),
            pictureInPicture: z.boolean(),
          }),
        )
        .handler(({ input }) =>
          browsers.setBounds(input.workspaceId, input.frame ?? undefined, input.pictureInPicture),
        ),
      back: os.input(workspaceInput).handler(({ input }) => browser(input.workspaceId).back()),
      forward: os
        .input(workspaceInput)
        .handler(({ input }) => browser(input.workspaceId).forward()),
      reload: os.input(workspaceInput).handler(({ input }) => browser(input.workspaceId).reload()),
      setMuted: os.input(z.object({ muted: z.boolean() })).handler(({ input }) => {
        settings.saveBrowser(input);
        browsers.applyMuted();
      }),
      close: os
        .input(workspaceInput.extend({ tabId: z.uuid().optional() }))
        .handler(({ input }) => browser(input.workspaceId).close(input.tabId)),
    },
  };

  return { router, dispose };
}
