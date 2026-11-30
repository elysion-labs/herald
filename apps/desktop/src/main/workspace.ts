import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createConversationRuntime } from '@herald/agent';
import type { AgentRunEnd, AgentTools } from '@herald/agent';
import { openDanmakuStore } from '@herald/danmaku';
import { assistantSettings } from '@herald/live-assistant/settings';
import type { AssistantSettingsUpdate } from '@herald/live-assistant/settings';
import { openMemoryLibrary } from '@herald/memory-tool';
import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';

import type { Attachment } from '../shared/attachments.ts';
import type { ChatModelChoice } from '../shared/model-settings.ts';
import type { openAppSettings } from './app-settings.ts';
import { prepareConversationInput } from './conversation-input.ts';
import { readDanmaku } from './danmaku-cursor.ts';
import { schema } from './db/index.ts';
import type { Database } from './db/index.ts';
import { openLiveRooms } from './live-rooms.ts';
import { openLiveSessionIndex } from './live-session-index.ts';
import type { openModelSettings } from './model-settings.ts';
import { readLiveCookies } from './platform-accounts.ts';
import { openSessionIndex } from './session-index.ts';
import { createVoiceContext } from './voice-context.ts';

export type { ConversationMode } from './session-index.ts';

interface WorkspaceOptions {
  db: Database;
  id: string;
  directory: string;
  agentDir: string;
  settings: ReturnType<typeof openAppSettings>;
  models: ReturnType<typeof openModelSettings>;
  onRunEnd: (event: AgentRunEnd) => void;
}

export function openWorkspace({
  db,
  id,
  directory,
  agentDir,
  settings,
  models,
  onRunEnd,
}: WorkspaceOptions) {
  mkdirSync(directory, { recursive: true });
  const memory = openMemoryLibrary(join(directory, 'memory'));
  const rooms = openLiveRooms(db, id);
  const danmaku = openDanmakuStore(db, id);
  const unsubscribe = rooms.onMessage(message => danmaku.add(message));
  const { workspaces } = schema;

  const sessions = openSessionIndex(db, directory, id);
  const liveSessions = openLiveSessionIndex(db, id, sessions, danmaku);
  const voice = createVoiceContext();

  /** 过长的文档全文存在工作区里：agent 的 read 工具只能访问工作区目录。 */
  function saveDocument(name: string, markdown: string) {
    const folder = join(directory, 'attachments');
    mkdirSync(folder, { recursive: true });

    const stem = name
      .replace(/\.[^.]+$/, '')
      .replaceAll(/[^\p{L}\p{N}_-]+/gu, '-')
      .slice(0, 60);

    const date = new Date().toISOString().slice(0, 10);
    const file = `${date}-${randomUUID().slice(0, 8)}-${stem || 'document'}.md`;
    writeFileSync(join(folder, file), markdown);

    return `attachments/${file}`;
  }

  const runtime = createConversationRuntime({
    store: sessions.store,
    agentDir,
    conversation: sessions.conversation,
    rename: sessions.rename,
    currentModel: conversationId => models.current(conversationId),
    agentSettings: settings.agent,
    onRunEnd,
    memory,
    danmaku,
    platforms: rooms.boundPlatforms,
    room: platform => rooms.status(platform) ?? undefined,
    readViewerCookie: (platform, signal) =>
      readLiveCookies(
        id,
        platform,
        signal,
        platform === 'bilibili' ? 'https://api.bilibili.com' : undefined,
      ),
    readDanmaku: conversationId =>
      readDanmaku(db, danmaku, sessions.conversation(conversationId), rooms.boundPlatforms()),
    readVoice: conversationId =>
      getAssistantSettings().voice.inject ? voice.read(conversationId) : undefined,
  });

  function getAssistantSettings() {
    return assistantSettings.parse(
      db
        .select({ assistant: workspaces.assistant })
        .from(workspaces)
        .where(eq(workspaces.id, id))
        .get()?.assistant,
    );
  }

  return {
    id,
    memory,
    rooms,
    danmaku,
    ...sessions,
    ...liveSessions,
    ...runtime,
    addVoice(id: string, sentences: readonly string[]) {
      if (sentences.length && getAssistantSettings().voice.inject) {
        voice.add(id, sentences);
      }
    },
    getAssistantSettings,
    saveAssistantSettings(input: AssistantSettingsUpdate) {
      const current = getAssistantSettings();

      const assistant = assistantSettings.parse({
        ...current,
        ...input,
        voice: { ...current.voice, ...input.voice },
      });

      db.update(workspaces).set({ assistant }).where(eq(workspaces.id, id)).run();

      if (!assistant.voice.inject) {
        voice.clear();
      }

      return assistant;
    },
    list() {
      const bound = rooms.boundPlatforms();

      return sessions
        .list()
        .map(row =>
          row.mode === 'assistant' && !row.liveStartedAt ? { ...row, livePlatforms: bound } : row,
        );
    },
    remove(id: string) {
      if (runtime.isRunning(id)) {
        throw new ORPCError('CONFLICT', { message: '这个会话正在回复，结束后再删除' });
      }

      sessions.remove(id);
    },
    setModelChoice(id: string, choice: ChatModelChoice) {
      sessions.conversation(id);

      return models.saveChoice(id, choice);
    },
    async send(
      id: string,
      { text, attachments }: { text: string; attachments: readonly Attachment[] },
      tools: AgentTools,
      publish: Parameters<typeof runtime.send>[3],
    ) {
      sessions.conversation(id);

      const input = await prepareConversationInput(text, attachments, { saveDocument });

      return runtime.send(id, input, tools, publish);
    },
    dispose() {
      unsubscribe();
      rooms.stop();
      danmaku.dispose();
      void memory.dispose().catch((error: unknown) => console.warn('关闭记忆索引失败', error));
    },
  };
}
