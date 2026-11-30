import { describe, expect, it } from 'vite-plus/test';

import { selectLatestRelease } from './releases.ts';

function release(tag: string, draft = false, body: string | null = '更新内容') {
  return { tag_name: tag, draft, body };
}

describe('selectLatestRelease', () => {
  it('orders prerelease numbers using semver across unsorted releases', () => {
    const releases = [
      release('v0.1.0-beta.10'),
      release('v0.1.0-beta.2'),
      release('v0.1.0-beta.9'),
    ];

    expect(selectLatestRelease(releases, '0.1.0-beta.2')).toEqual({
      version: '0.1.0-beta.10',
      notes: '更新内容',
      url: 'https://github.com/elysion-labs/herald/releases/tag/v0.1.0-beta.10',
    });
  });

  it('prefers stable over its prerelease and filters drafts and malformed tags', () => {
    const releases = [
      release('v9.0.0', true),
      release('next'),
      release('v0.1.0', false, null),
      release('v0.1.0-rc.1'),
      { tag_name: 'v5.0.0' },
    ];

    expect(selectLatestRelease(releases, '0.1.0-beta.0')).toMatchObject({
      version: '0.1.0',
      notes: '',
    });
  });

  it('compares release cores before prereleases and ignores build metadata precedence', () => {
    expect(selectLatestRelease([release('v0.2.0-beta.0')], '0.1.9')?.version).toBe('0.2.0-beta.0');
    expect(selectLatestRelease([release('v0.1.0+build.2')], '0.1.0+build.1')).toBeUndefined();
  });

  it('returns no update when all published versions are equal or older', () => {
    expect(
      selectLatestRelease([release('v0.1.0-beta.0'), release('v0.0.9')], '0.1.0-beta.0'),
    ).toBeUndefined();
    expect(selectLatestRelease([], '0.1.0')).toBeUndefined();
  });
});
