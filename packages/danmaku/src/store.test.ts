import { DatabaseSync } from 'node:sqlite';

import { count } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { afterEach, expect, it, vi } from 'vite-plus/test';

import * as schema from './schema.ts';
import { openDanmakuStore } from './store.ts';

const day = 24 * 60 * 60 * 1000;

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE danmaku (
    sequence integer PRIMARY KEY AUTOINCREMENT,
    evidence_id text NOT NULL UNIQUE,
    workspace_id text NOT NULL,
    platform text NOT NULL,
    room_id text NOT NULL,
    author_id text,
    author_name text,
    text text NOT NULL,
    received_at integer NOT NULL
  )`);

  const db = drizzle({ client: sqlite, schema });
  const rows = () => db.select({ count: count() }).from(schema.danmaku).get()?.count;

  return { db, rows };
}

function message(evidenceId: string) {
  return {
    evidenceId,
    platform: 'bilibili' as const,
    roomId: '1',
    authorId: '42',
    authorName: '观众',
    text: evidenceId,
    receivedAt: Date.now(),
  };
}

afterEach(() => vi.useRealTimers());

it('expires danmaku past retention while the store stays open', () => {
  vi.useFakeTimers({ now: new Date('2026-11-01T00:00:00Z') });
  const { db, rows } = setup();
  const store = openDanmakuStore(db, 'workspace');

  store.add(message('old'));
  store.flush();
  vi.setSystemTime(Date.now() + 29 * day);
  store.add(message('recent'));
  store.flush();
  expect(store.query({}).map(row => row.evidenceId)).toEqual(['old', 'recent']);

  // 跨过 30 天截止时间后，即使尚未到清理间隔，查询也不再返回过期弹幕。
  vi.setSystemTime(Date.now() + day + 1);
  expect(store.query({}).map(row => row.evidenceId)).toEqual(['recent']);
  expect(store.find('old')).toBeUndefined();
  expect(store.hasViewer('bilibili', '42', Date.now() - 2 * day)).toBe(false);
  expect(store.viewers({})).toMatchObject([{ viewerId: '42', count: 1 }]);
  expect(store.after(['bilibili'], 0, 30).rows.map(row => row.evidenceId)).toEqual(['recent']);

  // 到达清理间隔后，过期行从数据库删除。
  vi.setSystemTime(Date.now() + 10 * 60 * 1000);
  store.flush();
  expect(rows()).toBe(1);

  store.dispose();
});

it('limits deletes to one per interval', () => {
  vi.useFakeTimers({ now: new Date('2026-11-01T00:00:00Z') });
  const { db } = setup();
  const store = openDanmakuStore(db, 'workspace');
  const remove = vi.spyOn(db, 'delete');

  for (let index = 0; index < 20; index += 1) {
    store.query({});
  }

  expect(remove).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 10 * 60 * 1000);
  store.query({});
  store.query({});
  expect(remove).toHaveBeenCalledTimes(1);
  store.dispose();
});
