import { randomUUID } from 'node:crypto';
import { EventEmitter, on } from 'node:events';

import {
  defaultAssistantSettings,
  diffAssistantSettings,
  mergeAssistantSettings,
  revertAssistantSettings,
} from '@herald/live-assistant/settings';
import type { AssistantSettings, AssistantSettingsUpdate } from '@herald/live-assistant/settings';
import { ORPCError } from '@orpc/server';
import { and, eq } from 'drizzle-orm';

import { schema } from './db/index.ts';
import type { Database } from './db/index.ts';

export function openWorkspaceAssistantSettings(
  db: Database,
  workspaceId: string,
  onChange: (settings: AssistantSettings) => void,
) {
  const { workspaces, conversations, assistantSettingsChanges } = schema;
  const inWorkspace = eq(workspaces.id, workspaceId);
  const events = new EventEmitter<{ change: [] }>();

  function getAssistantSettings() {
    return mergeAssistantSettings(
      defaultAssistantSettings,
      db.select({ assistant: workspaces.assistant }).from(workspaces).where(inWorkspace).get()
        ?.assistant,
    );
  }

  function writeSettings(assistant: AssistantSettings) {
    db.update(workspaces).set({ assistant }).where(inWorkspace).run();
  }

  function notifyChange(settings: AssistantSettings) {
    onChange(settings);
    events.emit('change');
  }

  function findChange(id: string) {
    const change = db
      .select({
        changes: assistantSettingsChanges.changes,
        undone: assistantSettingsChanges.undone,
      })
      .from(assistantSettingsChanges)
      .innerJoin(conversations, eq(conversations.id, assistantSettingsChanges.conversationId))
      .where(and(eq(assistantSettingsChanges.id, id), eq(conversations.workspaceId, workspaceId)))
      .get();

    if (!change) {
      throw new ORPCError('NOT_FOUND', { message: '找不到这次直播助手设置修改' });
    }

    return change;
  }

  return {
    getAssistantSettings,
    saveAssistantSettings(input: AssistantSettingsUpdate) {
      const current = getAssistantSettings();
      const assistant = mergeAssistantSettings(current, input);

      if (diffAssistantSettings(current, assistant).length) {
        writeSettings(assistant);
        notifyChange(assistant);
      }

      return assistant;
    },
    updateAssistantSettings(this: void, conversationId: string, input: AssistantSettingsUpdate) {
      const conversation = db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(eq(conversations.id, conversationId), eq(conversations.workspaceId, workspaceId)),
        )
        .get();

      if (!conversation) {
        throw new ORPCError('NOT_FOUND', { message: '找不到会话' });
      }

      const current = getAssistantSettings();
      const assistant = mergeAssistantSettings(current, input);
      const changes = diffAssistantSettings(current, assistant);

      if (!changes.length) {
        return { changeId: null, changes };
      }

      const changeId = randomUUID();
      db.transaction(() => {
        writeSettings(assistant);
        db.insert(assistantSettingsChanges).values({ id: changeId, conversationId, changes }).run();
      });
      notifyChange(assistant);

      return { changeId, changes };
    },
    assistantSettingsChangeStatus(id: string) {
      return { undone: findChange(id).undone };
    },
    undoAssistantSettingsChange(id: string) {
      const change = findChange(id);

      if (change.undone) {
        return { undone: true, overwritten: [] };
      }

      const { settings, overwritten } = revertAssistantSettings(
        getAssistantSettings(),
        change.changes,
      );

      db.transaction(() => {
        writeSettings(settings);
        db.update(assistantSettingsChanges)
          .set({ undone: true })
          .where(eq(assistantSettingsChanges.id, id))
          .run();
      });
      notifyChange(settings);

      return { undone: true, overwritten };
    },
    async *watchAssistantSettings(signal?: AbortSignal) {
      const stream = on(events, 'change', { signal });

      try {
        // 订阅建立后读一次快照，覆盖页面加载或重连期间的修改。
        yield getAssistantSettings();

        for await (const _ of stream) {
          yield getAssistantSettings();
        }
      } finally {
        await stream.return?.();
      }
    },
  };
}
