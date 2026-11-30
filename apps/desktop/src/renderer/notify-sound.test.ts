import { describe, expect, it, vi } from 'vite-plus/test';

import { debounceNotificationSound, shouldPlayNotificationSound } from './notify-sound.ts';

describe('提示音', () => {
  const chat = { type: 'conversation' } as const;
  const gift = { type: 'reminder', kind: 'gift', delivered: true } as const;
  const periodic = { type: 'reminder', kind: 'periodic', delivered: true } as const;
  const skipped = { ...gift, delivered: false };

  it('关闭时静音，所有 Agent 模式涵盖聊天、提醒和跳过的提醒', () => {
    for (const event of [chat, gift, periodic, skipped]) {
      expect(shouldPlayNotificationSound('off', event)).toBe(false);
      expect(shouldPlayNotificationSound('all', event)).toBe(true);
    }
  });

  it('仅直播提醒模式只播放已送达的白名单提醒', () => {
    for (const kind of ['gift', 'welcome', 'entry', 'silence', 'liveStart'] as const) {
      expect(shouldPlayNotificationSound('live', { ...gift, kind })).toBe(true);
    }

    for (const kind of ['viewer', 'keyword', 'periodic', 'liveEnd', 'heat'] as const) {
      expect(shouldPlayNotificationSound('live', { ...gift, kind })).toBe(false);
    }

    expect(shouldPlayNotificationSound('live', chat)).toBe(false);
    expect(shouldPlayNotificationSound('live', skipped)).toBe(false);
  });

  it('立即播放第一次，合并 1.5 秒内的触发', () => {
    const play = vi.fn();
    let now = 0;
    const notify = debounceNotificationSound(play, () => now);

    notify();
    expect(play).toHaveBeenCalledTimes(1);

    now = 1499;
    notify();
    expect(play).toHaveBeenCalledTimes(1);

    now = 1500;
    notify();
    expect(play).toHaveBeenCalledTimes(2);
  });
});
