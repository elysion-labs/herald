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
