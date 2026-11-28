import { freshDanmaku } from '@herald/danmaku';
import type { DanmakuStore } from '@herald/danmaku';
import type { LivePlatform } from '@herald/live';
import { and, eq } from 'drizzle-orm';

import { schema } from './db/index.ts';
import type { Database } from './db/index.ts';
import type { Conversation } from './session-index.ts';

const injectLimit = 30;

/**
 * 助手模式：读取游标之后的新弹幕（最多 30 条）；普通模式返回 undefined。
 *
 * 读取不推进游标，调用方确认这批弹幕已被处理后再调用 commit，
 * 这样模型调用失败并回退分支时，下次仍能读到同一批弹幕。
 */
export function readDanmaku(
  db: Database,
  danmaku: DanmakuStore,
  conversation: Conversation,
  platforms: readonly LivePlatform[],
) {
  if (conversation.mode !== 'assistant') {
    return undefined;
  }

  const read = conversation.danmakuCursor;
  const fresh = freshDanmaku(danmaku, platforms, read, injectLimit);

  return {
    ...fresh,
    commit() {
      if (fresh.cursor === read) {
        return;
      }

      // 仅当游标仍停在读取时的位置才推进，避免覆盖期间已经提交的更新进度。
      db.update(schema.conversations)
        .set({ danmakuCursor: fresh.cursor })
        .where(
          and(
            eq(schema.conversations.workspaceId, conversation.workspaceId),
            eq(schema.conversations.id, conversation.id),
            eq(schema.conversations.danmakuCursor, read),
          ),
        )
        .run();
    },
  };
}
