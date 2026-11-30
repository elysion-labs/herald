import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

import { douyinAdapter } from './douyin.ts';

const secUid = 'MS4wLjABAAAAexample';

function stubFetch(share: unknown) {
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('/webcast/user/')) {
      return Response.json({
        data: {
          nickname: '小鱼干',
          signature: '爱唱歌',
          display_id: 'fish123',
          sec_uid: secUid,
          follow_info: { follower_count: 765 },
          pay_grade: { level: 7 },
          verified_reason: '',
        },
      });
    }

    if (share instanceof Error) {
      throw share;
    }

    return Response.json(share);
  });

  vi.stubGlobal('fetch', fetch);

  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('douyin viewer profile', () => {
  it('skips privacy placeholder IDs without requesting', async () => {
    const fetch = stubFetch({});

    await expect(douyinAdapter.fetchViewerProfile?.('111111')).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resolves the sec_uid homepage and merges share page counts', async () => {
    const fetch = stubFetch({
      user_info: { aweme_count: 72, total_favorited: '1234', show_favorite_list: false },
    });

    const profile = await douyinAdapter.fetchViewerProfile?.('4038969198654356');

    expect(fetch.mock.calls[0]?.[0]).toContain('target_uid=4038969198654356');
    expect(profile).toMatchObject({
      name: '小鱼干',
      handle: 'fish123',
      level: 7,
      followers: 765,
      likes: 1234,
      posts: 72,
      official: null,
      homepage: `https://www.douyin.com/user/${secUid}`,
    });
    expect(profile?.tabs.map(tab => tab.url.split('?')[1])).toEqual([
      'showTab=post',
      'showTab=recommend',
      'showTab=like',
    ]);
    expect(profile?.tabs[2]?.note).toBe('可能已设为私密');
  });

  it('keeps the live profile when the share page fails', async () => {
    stubFetch(new Error('blocked'));

    const profile = await douyinAdapter.fetchViewerProfile?.('4038969198654356');

    expect(profile).toMatchObject({ name: '小鱼干', posts: null, likes: null });
  });
});
