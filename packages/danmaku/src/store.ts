import type { LivePlatform } from '@herald/live';
import { and, count, desc, eq, gt, gte, inArray, lt, lte, max, or, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import * as schema from './schema.ts';

/** 任意同步 SQLite drizzle 实例（例如 drizzle-orm/node-sqlite）。 */
export type DanmakuDatabase = BaseSQLiteDatabase<'sync', any, any, any>;

/** 写入一条弹幕需要的字段；evidenceId 供记忆核验引用。 */
export interface DanmakuMessage {
  evidenceId: string;
  platform: LivePlatform;
  roomId: string;
  authorId: string | null;
  authorName: string | null;
  text: string;
  receivedAt: number;
}

const flushDelay = 1000;
const retention = 30 * 24 * 60 * 60 * 1000;
/** 运行期间删除过期弹幕的最小间隔；查询本身始终按截止时间过滤。 */
const pruneInterval = 10 * 60 * 1000;

export type StoredDanmaku = typeof schema.danmaku.$inferSelect;

export interface DanmakuQuery {
  platform?: LivePlatform;
  platforms?: readonly LivePlatform[];
  since?: number;
  until?: number;
  /** 观众 UID 或昵称（昵称模糊匹配）。 */
  viewer?: string;
  keyword?: string;
  limit?: number;
}

function escapeLike(value: string) {
  return value.replaceAll(/[\\%_]/g, character => `\\${character}`);
}

/**
 * 弹幕持久化：收到的弹幕先进缓冲区，每秒用一个事务批量写入，保留 30 天。
 * 查询前会先落盘缓冲区，保证刚到的弹幕也能查到。
 */
export function openDanmakuStore(db: DanmakuDatabase, workspaceId: string) {
  const { danmaku } = schema;
  let buffer: (DanmakuMessage & { workspaceId: string })[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let prunedAt = Number.NEGATIVE_INFINITY;

  /** 保留期截止时刻，早于它的弹幕视为已过期。 */
  const cutoff = () => Date.now() - retention;

  /** 限频删除过期弹幕，让长时间运行的应用也不超过保留期。 */
  function prune() {
    const now = Date.now();

    if (now - prunedAt < pruneInterval) {
      return;
    }

    prunedAt = now;
    db.delete(danmaku)
      .where(and(eq(danmaku.workspaceId, workspaceId), lt(danmaku.receivedAt, now - retention)))
      .run();
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    prune();

    if (!buffer.length) {
      return;
    }

    const rows = buffer;
    db.transaction(() => {
      for (let offset = 0; offset < rows.length; offset += 100) {
        db.insert(danmaku)
          .values(rows.slice(offset, offset + 100))
          .onConflictDoNothing()
          .run();
      }
    });
    buffer = [];
  }

  function filters({ platform, platforms, since, until, viewer, keyword }: DanmakuQuery) {
    const name = viewer && `%${escapeLike(viewer)}%`;
    // 两次清理之间仍可能留有过期行，查询时直接排除。
    const earliest = Math.max(since ?? 0, cutoff());

    return and(
      eq(danmaku.workspaceId, workspaceId),
      gte(danmaku.receivedAt, earliest),
      platform ? eq(danmaku.platform, platform) : undefined,
      platforms ? inArray(danmaku.platform, platforms) : undefined,
      until === undefined ? undefined : lte(danmaku.receivedAt, until),
      name
        ? or(eq(danmaku.authorId, viewer), sql`${danmaku.authorName} LIKE ${name} ESCAPE '\\'`)
        : undefined,
      keyword ? sql`${danmaku.text} LIKE ${`%${escapeLike(keyword)}%`} ESCAPE '\\'` : undefined,
    );
  }

  prune();

  return {
    add(message: DanmakuMessage) {
      buffer.push({
        workspaceId,
        evidenceId: message.evidenceId,
        platform: message.platform,
        roomId: message.roomId,
        authorId: message.authorId,
        authorName: message.authorName,
        text: message.text,
        receivedAt: message.receivedAt,
      });
      timer ??= setTimeout(flush, flushDelay);
    },
    /** 按 evidence_id 找一条弹幕，用于核验观众记忆的来源。 */
    find(evidenceId: string) {
      prune();

      const found =
        buffer.find(row => row.evidenceId === evidenceId) ??
        db
          .select()
          .from(danmaku)
          .where(and(eq(danmaku.workspaceId, workspaceId), eq(danmaku.evidenceId, evidenceId)))
          .get();

      return found && found.receivedAt >= cutoff() ? found : undefined;
    },
    /** 按条件查询，结果按时间正序返回最近的 limit 条。 */
    query(input: DanmakuQuery) {
      flush();

      return db
        .select()
        .from(danmaku)
        .where(filters(input))
        .orderBy(desc(danmaku.receivedAt))
        .limit(Math.min(input.limit ?? 50, 200))
        .all()
        .reverse();
    },
    hasViewer(platform: LivePlatform, viewerId: string, before: number) {
      flush();
      const earliest = cutoff();

      return (
        db
          .select({ sequence: danmaku.sequence })
          .from(danmaku)
          .where(
            and(
              eq(danmaku.workspaceId, workspaceId),
              eq(danmaku.platform, platform),
              eq(danmaku.authorId, viewerId),
              gte(danmaku.receivedAt, earliest),
              lt(danmaku.receivedAt, before),
            ),
          )
          .get() !== undefined
      );
    },
    /** 发言最多的观众。 */
    viewers(input: DanmakuQuery) {
      flush();
      const total = count();

      return db
        .select({
          platform: danmaku.platform,
          viewerId: danmaku.authorId,
          viewerName: danmaku.authorName,
          count: total,
        })
        .from(danmaku)
        .where(filters(input))
        .groupBy(danmaku.platform, danmaku.authorId)
        .orderBy(desc(total))
        .limit(Math.min(input.limit ?? 20, 100))
        .all();
    },
    /** 每分钟弹幕量，按时间正序。 */
    timeline(input: DanmakuQuery) {
      flush();
      const minute = sql<number>`(${danmaku.receivedAt} / 60000) * 60000`;

      return db
        .select({ minute, count: count() })
        .from(danmaku)
        .where(filters(input))
        .groupBy(minute)
        .orderBy(desc(minute))
        .limit(Math.min(input.limit ?? 60, 240))
        .all()
        .reverse();
    },
    /** 游标之后的新弹幕（助手模式增量注入用）。 */
    before(since: number) {
      flush();

      return (
        db
          .select({ cursor: max(danmaku.sequence) })
          .from(danmaku)
          .where(and(eq(danmaku.workspaceId, workspaceId), lt(danmaku.receivedAt, since)))
          .get()?.cursor ?? 0
      );
    },
    after(platforms: readonly LivePlatform[], cursor: number, limit: number) {
      flush();
      const where = and(filters({ platforms }), gt(danmaku.sequence, cursor));
      const total = db.select({ count: count() }).from(danmaku).where(where).get()?.count ?? 0;

      const rows = db
        .select()
        .from(danmaku)
        .where(where)
        .orderBy(desc(danmaku.sequence))
        .limit(limit)
        .all()
        .reverse();

      return { rows, skipped: Math.max(0, total - rows.length) };
    },
    flush,
    dispose() {
      if (timer) {
        clearTimeout(timer);
      }

      flush();
    },
  };
}

export type DanmakuStore = ReturnType<typeof openDanmakuStore>;
