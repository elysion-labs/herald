import { mkdtempSync, rmSync } from 'node:fs';
import type * as FileSystem from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vite-plus/test';

const scans = vi.hoisted(() => ({ count: 0 }));

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof FileSystem>();

  return {
    ...fs,
    readdirSync: ((...args: Parameters<typeof fs.readdirSync>) => {
      scans.count += 1;

      return fs.readdirSync(...args);
    }) as typeof fs.readdirSync,
  };
});

const { openMemoryLibrary } = await import('./index.ts');

const directories: string[] = [];

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'herald-memory-'));
  directories.push(directory);

  return openMemoryLibrary(directory);
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const evidence = { id: 'source', type: 'manual' } as const;

it('answers viewer facts from the index without rescanning the platform', () => {
  const memory = setup();
  memory.save('bilibili', { viewerId: '1', fact: '喜欢猫', quote: '我喜欢猫' }, evidence);
  memory.save('bilibili', { viewerId: '2', fact: '住在杭州', quote: '杭州' }, evidence);

  const latest = memory.save(
    'bilibili',
    { viewerId: '1', fact: '在学吉他', quote: '吉他' },
    evidence,
  );

  memory.save('douyin', { viewerId: '1', fact: '抖音记忆', quote: '抖音' }, evidence);

  scans.count = 0;

  for (let index = 0; index < 50; index += 1) {
    expect(memory.viewerFacts('bilibili', '1')).toEqual(['在学吉他', '喜欢猫']);
    expect(memory.viewerFacts('bilibili', '陌生人')).toEqual([]);
  }

  expect(memory.viewerFacts('douyin', '1')).toEqual(['抖音记忆']);
  expect(scans.count).toBe(0);

  memory.remove('bilibili', latest.id);
  expect(memory.viewerFacts('bilibili', '1')).toEqual(['喜欢猫']);
  expect(memory.viewerFacts('bilibili', '2')).toEqual(['住在杭州']);
  expect(scans.count).toBe(0);
});

it('builds the index from existing files once per platform', () => {
  const directory = mkdtempSync(join(tmpdir(), 'herald-memory-'));
  directories.push(directory);
  openMemoryLibrary(directory).save(
    'bilibili',
    { viewerId: '9', fact: '旧记忆', quote: '旧' },
    evidence,
  );

  const reopened = openMemoryLibrary(directory);
  scans.count = 0;
  expect(reopened.viewerFacts('bilibili', '9')).toEqual(['旧记忆']);
  expect(reopened.viewerFacts('bilibili', '9')).toEqual(['旧记忆']);
  expect(scans.count).toBe(1);
});

it('completes todos and hides them from viewer facts and the digest', () => {
  const memory = setup();
  memory.save('shared', { fact: '答谢不叫老板', quote: '别叫老板' }, evidence);

  const todo = memory.save(
    'bilibili',
    { viewerId: '7', kind: 'todo', fact: '下场补唱《晴天》', quote: '下次唱晴天' },
    evidence,
  );

  memory.save('bilibili', { viewerId: '7', fact: '喜欢周杰伦', quote: '周杰伦' }, evidence);

  expect(memory.viewerFacts('bilibili', '7')).toEqual(['喜欢周杰伦', '【待办】下场补唱《晴天》']);

  const digest = memory.digest(['bilibili']);
  expect(digest).toContain('### 未完成的待办');
  expect(digest).toContain(`- [${todo.id.slice(0, 8)}] 下场补唱《晴天》（B 站观众 7，`);
  expect(digest).toContain('### 约定与偏好');
  expect(digest).toContain('答谢不叫老板');
  expect(memory.digest([])).not.toContain('晴天');

  expect(memory.find(['shared', 'bilibili'], todo.id.slice(0, 8))?.id).toBe(todo.id);
  const done = memory.complete('bilibili', todo.id);
  expect(done.doneAt).toBeTypeOf('number');
  expect(memory.read('bilibili', todo.id)?.doneAt).toBe(done.doneAt);
  expect(memory.viewerFacts('bilibili', '7')).toEqual(['喜欢周杰伦']);
  expect(memory.digest(['bilibili'])).not.toContain('晴天');

  memory.complete('bilibili', todo.id, false);
  expect(memory.read('bilibili', todo.id)?.doneAt).toBeUndefined();
  expect(memory.viewerFacts('bilibili', '7')).toContain('【待办】下场补唱《晴天》');
});

it('refuses to complete notes and returns no digest when empty', () => {
  const memory = setup();
  expect(memory.digest(['bilibili', 'douyin'])).toBeUndefined();

  const note = memory.save('shared', { fact: '周五连麦', quote: '周五连麦' }, evidence);
  expect(() => memory.complete('shared', note.id)).toThrow('只有待办可以标记完成');
});

it('lists the newest memories within the digest budget', () => {
  const memory = setup();

  for (let index = 0; index < 70; index += 1) {
    memory.save('shared', { fact: `约定 ${index}`, quote: `约定 ${index}` }, evidence);
  }

  const digest = memory.digest([]) ?? '';
  expect(digest.match(/^- \[/gm)).toHaveLength(60);
  expect(digest).toContain('另有 10 条较早的记忆未列出');
});
