import { EventEmitter } from 'node:events';

import type { LiveActivity, LivePlatform, LiveViewer } from '@herald/live';
import { afterEach, expect, it, vi } from 'vite-plus/test';

import { createLiveAssistant } from './engine.ts';
import type { AssistantHost, AssistantMessage } from './engine.ts';
import { reminderPrompt } from './prompt.ts';
import {
  defaultAssistantSettings,
  describeTrigger,
  reminderPlatform,
  reminderTrigger,
} from './settings.ts';

type HostOverrides = Partial<
  Pick<
    AssistantHost<string[]>,
    'activeConversation' | 'isRunning' | 'settings' | 'viewerFacts' | 'voiceConversation'
  >
>;

function setup(id: string, overrides: HostOverrides = {}) {
  const events = new EventEmitter<{ message: [AssistantMessage]; activity: [LiveActivity] }>();
  const remind = vi.fn<AssistantHost<string[]>['remind']>().mockResolvedValue({ delivered: true });

  const assistant = createLiveAssistant({
    activeConversation: () => id,
    platforms: () => ['bilibili', 'douyin'],
    isRunning: () => false,
    remind,
    viewerFacts: () => [],
    roomConnected: () => true,
    viewerSeenBefore: () => false,
    onMessage(listener) {
      events.on('message', listener);

      return () => events.off('message', listener);
    },
    onActivity(listener) {
      events.on('activity', listener);

      return () => events.off('activity', listener);
    },
    settings: () => ({
      ...defaultAssistantSettings,
      periodic: { enabled: true, minutes: 1, minMessages: 2 },
      silence: { enabled: false, seconds: 120 },
    }),
    ...overrides,
  });

  function enter(
    viewerId: string,
    viewer: Partial<LiveViewer>,
    platform: LivePlatform = 'bilibili',
  ) {
    events.emit('activity', {
      kind: 'entry',
      platform,
      roomId: '1',
      key: null,
      receivedAt: Date.now(),
      viewer: {
        id: viewerId,
        name: viewerId,
        badge: null,
        guardLevel: null,
        payLevel: null,
        ...viewer,
      },
    });
  }

  function sendGift(
    viewerId: string,
    detail: Partial<Omit<Extract<LiveActivity, { kind: 'gift' }>, 'kind' | 'viewer'>> = {},
  ) {
    events.emit('activity', {
      kind: 'gift',
      platform: 'bilibili',
      roomId: '1',
      key: null,
      receivedAt: Date.now(),
      giftName: '礼物',
      count: 1,
      value: 10,
      ...detail,
      viewer: { id: viewerId, name: viewerId, badge: null, guardLevel: null, payLevel: null },
    });
  }

  return { assistant, enter, events, remind, sendGift };
}

afterEach(() => vi.useRealTimers());

it('关闭关注词后不再发送已有的待处理提醒', async () => {
  vi.useFakeTimers();
  let busy = true;
  let enabled = true;

  const { assistant, events, remind } = setup('workspace', {
    isRunning: () => busy,
    settings: () => ({ ...defaultAssistantSettings, keywords: { enabled, words: ['抽奖'] } }),
  });

  try {
    events.emit('message', {
      platform: 'bilibili',
      authorId: '123',
      authorName: '观众',
      text: '要抽奖吗',
      receivedAt: Date.now(),
    });
    enabled = false;
    busy = false;

    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).not.toHaveBeenCalled();
  } finally {
    assistant.dispose();
  }
});

it('在助手空闲且主播停止说话后，将多次句尾合并成一轮', async () => {
  vi.useFakeTimers();
  let busy = true;

  const { assistant, remind } = setup('assistant', {
    activeConversation: () => undefined,
    voiceConversation: () => 'assistant',
    isRunning: () => busy,
    settings: () => ({ ...defaultAssistantSettings, voice: { inject: false, autoThink: true } }),
  });

  try {
    assistant.voice('assistant', { speaking: false, ended: true });
    assistant.voice('assistant', { speaking: false, ended: true });
    assistant.voice('assistant', { speaking: true, ended: false });
    busy = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).not.toHaveBeenCalled();
    assistant.voice('assistant', { speaking: false, ended: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).toHaveBeenCalledExactlyOnceWith(
      'assistant',
      { kind: 'voice' },
      expect.any(Function),
    );
  } finally {
    assistant.dispose();
  }
});

it('禁止已关闭或属于上一场会话的句尾触发', async () => {
  vi.useFakeTimers();
  let current = 'previous';
  let enabled = true;

  const { assistant, remind } = setup('assistant', {
    voiceConversation: () => current,
    isRunning: id => id === 'previous',
    settings: () => ({ ...defaultAssistantSettings, voice: { inject: true, autoThink: enabled } }),
  });

  try {
    assistant.voice('previous', { speaking: false, ended: true });
    current = 'current';
    await vi.advanceTimersByTimeAsync(5000);
    enabled = false;
    assistant.voice('current', { speaking: false, ended: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).not.toHaveBeenCalled();
  } finally {
    assistant.dispose();
  }
});

it('按工作区合并定时统计，互动提醒保留事件平台', async () => {
  vi.useFakeTimers();
  const combined = setup('combined');
  const separate = setup('separate');

  try {
    await vi.advanceTimersByTimeAsync(5000);
    const message = { text: '你好', authorId: '123', authorName: '观众', receivedAt: Date.now() };
    combined.events.emit('message', { ...message, platform: 'bilibili' });
    combined.events.emit('message', { ...message, platform: 'douyin' });
    separate.events.emit('message', { ...message, platform: 'bilibili' });
    await vi.advanceTimersByTimeAsync(55_000);
    combined.enter('进场观众', { payLevel: 35 });
    await vi.advanceTimersByTimeAsync(5000);

    expect(combined.remind).toHaveBeenCalledExactlyOnceWith(
      'combined',
      { kind: 'periodic', minutes: 1, count: 2 },
      expect.any(Function),
    );
    expect(separate.remind).not.toHaveBeenCalled();

    combined.sendGift('123', { platform: 'douyin', roomId: '2', value: 20 });
    await vi.advanceTimersByTimeAsync(8000);
    expect(combined.remind).toHaveBeenLastCalledWith(
      'combined',
      expect.objectContaining({
        kind: 'gift',
        items: [expect.objectContaining({ platform: 'douyin' })],
      }),
      expect.any(Function),
    );

    await vi.advanceTimersByTimeAsync(62_000);
    expect(combined.remind.mock.lastCall?.[1]).toMatchObject({
      kind: 'entry',
      viewers: [{ viewerId: '进场观众' }],
    });
  } finally {
    combined.assistant.dispose();
    separate.assistant.dispose();
  }
});

it('在固定窗口合并达标礼物，按平台和 UID 累加数量并忽略重复事件', async () => {
  vi.useFakeTimers();
  const { assistant, remind, sendGift } = setup('live');

  try {
    sendGift('低于门槛', { value: 9 });
    await vi.advanceTimersByTimeAsync(8000);
    expect(remind).not.toHaveBeenCalled();

    sendGift('42', { count: 2, value: 20, key: '1' });
    sendGift('42', { count: 2, value: 20, key: '1' });
    await vi.advanceTimersByTimeAsync(7000);
    sendGift('42', { count: 3, value: 30 });
    sendGift('42', { platform: 'douyin', key: '1' });
    sendGift('其他观众');
    await vi.advanceTimersByTimeAsync(999);
    expect(remind).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(remind).toHaveBeenCalledTimes(1);
    const trigger = reminderTrigger.parse(remind.mock.lastCall?.[1]);
    expect(trigger).toMatchObject({
      kind: 'gift',
      items: [
        { platform: 'bilibili', viewerId: '42', item: '送出 礼物 ×5', value: 50 },
        { platform: 'douyin', viewerId: '42', item: '送出 礼物 ×1', value: 10 },
        { viewerId: '其他观众' },
      ],
    });
    expect(describeTrigger(trigger)).toBe('42 送出 礼物 ×5 等 3 项互动');
    expect(reminderPlatform(trigger)).toBeUndefined();
    expect(reminderPrompt(trigger, '[]')).toContain('合并答谢多位观众');

    sendGift('下批观众');
    await vi.advanceTimersByTimeAsync(8000);
    expect(remind).toHaveBeenCalledTimes(2);
    expect(remind.mock.lastCall?.[1]).toMatchObject({ items: [{ viewerId: '下批观众' }] });
  } finally {
    assistant.dispose();
  }
});

it('优先互动缩短窗口并排在普通礼物前，主播输入时也能处理', async () => {
  vi.useFakeTimers();
  const { assistant, events, remind, sendGift } = setup('live');

  try {
    sendGift('普通礼物');
    await vi.advanceTimersByTimeAsync(2000);
    assistant.typing('live');
    events.emit('activity', {
      kind: 'superChat',
      platform: 'bilibili',
      roomId: '1',
      key: 'sc',
      receivedAt: Date.now(),
      viewer: { id: 'sc', name: '留言观众', badge: null, guardLevel: null, payLevel: null },
      text: '想听这首歌',
      value: 30,
    });
    await vi.advanceTimersByTimeAsync(1999);
    sendGift('大额礼物', { value: 100 });
    expect(remind).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(remind).toHaveBeenCalledTimes(1);
    expect(remind.mock.lastCall?.[1]).toMatchObject({
      items: [
        { item: '醒目留言：「想听这首歌」' },
        { viewerId: '大额礼物' },
        { viewerId: '普通礼物' },
      ],
    });

    sendGift('下批大额礼物', { value: 100 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(remind).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(remind).toHaveBeenCalledTimes(2);
  } finally {
    assistant.dispose();
  }
});

it('忙碌期间跨窗口收到的礼物进入同一待处理批次', async () => {
  vi.useFakeTimers();
  let running = true;
  const { assistant, remind, sendGift } = setup('live', { isRunning: () => running });

  try {
    sendGift('首位');
    await vi.advanceTimersByTimeAsync(20_000);
    sendGift('第二位', { value: 100 });
    await vi.advanceTimersByTimeAsync(10_000);
    sendGift('首位');
    expect(remind).not.toHaveBeenCalled();

    running = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).toHaveBeenCalledTimes(1);
    expect(remind.mock.lastCall?.[1]).toMatchObject({
      items: [{ viewerId: '第二位' }, { viewerId: '首位', item: '送出 礼物 ×2' }],
    });
  } finally {
    assistant.dispose();
  }
});

it('下播时交付剩余答谢，切换场次时旧批次不会发给新会话', async () => {
  vi.useFakeTimers();
  let activeId: string | undefined = 'first';
  const { assistant, remind, sendGift } = setup('first', { activeConversation: () => activeId });

  try {
    sendGift('下播前的观众');
    activeId = undefined;
    await assistant.flushGifts('first');
    expect(remind).toHaveBeenCalledExactlyOnceWith(
      'first',
      expect.objectContaining({ items: [expect.objectContaining({ viewerId: '下播前的观众' })] }),
      expect.any(Function),
    );

    activeId = 'second';
    sendGift('旧场观众');
    activeId = 'third';
    sendGift('新场观众');
    await vi.advanceTimersByTimeAsync(8000);
    expect(remind).toHaveBeenCalledTimes(2);
    expect(remind).toHaveBeenLastCalledWith(
      'third',
      expect.objectContaining({ items: [expect.objectContaining({ viewerId: '新场观众' })] }),
      expect.any(Function),
    );
  } finally {
    assistant.dispose();
  }
});

it('旧单人答谢记录仍显示原有摘要与平台', () => {
  const trigger = reminderTrigger.parse({
    kind: 'gift',
    platform: 'bilibili',
    viewerId: '42',
    viewerName: '送礼观众',
    item: '送出 礼物 ×1',
    value: 10,
  });

  expect(describeTrigger(trigger)).toBe('送礼观众 送出 礼物 ×1');
  expect(reminderPlatform(trigger)).toBe('bilibili');
});

it.each([
  ['bilibili', '荣耀等级'],
  ['douyin', '财富等级'],
] as const)('按 %s 的等级判断进场提醒并使用平台称呼', async (platform, levelName) => {
  vi.useFakeTimers();
  const { assistant, enter, remind } = setup('live');

  try {
    enter('42', {}, platform);
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).not.toHaveBeenCalled();

    enter('42', { payLevel: 35 }, platform);
    await vi.advanceTimersByTimeAsync(5000);
    const trigger = reminderTrigger.parse(remind.mock.lastCall?.[1]);

    expect(trigger).toMatchObject({
      kind: 'entry',
      viewers: [{ platform, viewerId: '42', identity: `${levelName} 35 级` }],
    });
    expect(reminderPrompt(trigger, '[]')).toContain(`${levelName} 35 级`);
  } finally {
    assistant.dispose();
  }
});

it('合并冷却、回复和输入期间的进场，同平台 UID 去重', async () => {
  vi.useFakeTimers();
  let running = false;
  const { assistant, enter, remind } = setup('live', { isRunning: () => running });

  try {
    enter('首位', { payLevel: 35 });
    expect(remind).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).toHaveBeenCalledTimes(1);

    enter('42', { name: 'A', payLevel: 35 });
    enter('42', { name: '重复事件', payLevel: 35 });
    await vi.advanceTimersByTimeAsync(55_000);
    expect(remind).toHaveBeenCalledTimes(1);

    running = true;
    enter('42', { name: 'B', payLevel: 35 }, 'douyin');
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).toHaveBeenCalledTimes(1);

    running = false;
    assistant.typing('live');
    enter('43', { name: 'C', payLevel: 35 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(remind).toHaveBeenCalledTimes(2);
    const trigger = reminderTrigger.parse(remind.mock.lastCall?.[1]);
    expect(trigger).toMatchObject({
      kind: 'entry',
      viewers: [
        { platform: 'bilibili', viewerId: '42', viewerName: 'A' },
        { platform: 'douyin', viewerId: '42', viewerName: 'B' },
        { platform: 'bilibili', viewerId: '43', viewerName: 'C' },
      ],
    });
    expect(describeTrigger(trigger)).toBe('A、B 等 3 人进场');
    expect(reminderPlatform(trigger)).toBeUndefined();

    enter('42', { payLevel: 35 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remind).toHaveBeenCalledTimes(2);
  } finally {
    assistant.dispose();
  }
});

it('队列满时保留优先级最高的五人，同级以先到为准', async () => {
  vi.useFakeTimers();

  const { assistant, enter, remind } = setup('live', {
    viewerFacts: (_platform, id) => (id === 'memory' ? ['喜欢聊音乐'] : []),
  });

  try {
    enter('low-badge', { badge: { name: '粉丝牌', level: 21 } });
    enter('first-badge', { badge: { name: '粉丝牌', level: 30 } });
    enter('second-badge', { badge: { name: '粉丝牌', level: 30 } });
    enter('low-pay', { payLevel: 30 }, 'douyin');
    enter('high-pay', { payLevel: 40 });
    enter('guard', { guardLevel: 3 });
    enter('memory', {});
    await vi.advanceTimersByTimeAsync(5000);

    expect(remind).toHaveBeenCalledTimes(1);
    const trigger = reminderTrigger.parse(remind.mock.lastCall?.[1]);
    expect(trigger).toMatchObject({
      kind: 'entry',
      viewers: [
        { viewerId: 'memory', facts: ['喜欢聊音乐'] },
        { viewerId: 'guard', identity: '舰长' },
        { viewerId: 'high-pay' },
        { viewerId: 'low-pay' },
        { viewerId: 'first-badge' },
      ],
    });
    const prompt = reminderPrompt(trigger, '[]', true);
    expect(prompt).toContain('"platform": "douyin"');
    expect(prompt).toContain('"uid": "low-pay"');
    expect(prompt).toContain('喜欢聊音乐');
    expect(prompt).toContain('可以一个都不选');
    expect(prompt).toContain('理由和一句自然');
    expect(prompt).toContain('只回复 SKIP');
  } finally {
    assistant.dispose();
  }
});

it('等候满两分钟的进场会过期，之后再次进场可以入队', async () => {
  vi.useFakeTimers();
  let running = true;
  const { assistant, enter, remind } = setup('live', { isRunning: () => running });

  try {
    enter('过期观众', { payLevel: 40 });
    await vi.advanceTimersByTimeAsync(115_000);
    enter('新观众', { payLevel: 35 });
    running = false;
    await vi.advanceTimersByTimeAsync(5000);

    expect(remind.mock.lastCall?.[1]).toMatchObject({
      kind: 'entry',
      viewers: [{ viewerId: '新观众' }],
    });

    enter('过期观众', { payLevel: 40 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remind).toHaveBeenCalledTimes(2);
    expect(remind.mock.lastCall?.[1]).toMatchObject({
      kind: 'entry',
      viewers: [{ viewerId: '过期观众' }],
    });
  } finally {
    assistant.dispose();
  }
});

it('进场队列独立于其他工作区，换场后清空', async () => {
  vi.useFakeTimers();
  let activeId = 'first';
  const first = setup(activeId, { activeConversation: () => activeId });
  const separate = setup('separate');

  try {
    first.enter('旧场观众', { payLevel: 35 });
    separate.enter('隔壁观众', { payLevel: 35 });
    activeId = 'next';
    first.enter('新场观众', { payLevel: 35 });
    await vi.advanceTimersByTimeAsync(5000);

    expect(first.remind).toHaveBeenCalledExactlyOnceWith(
      'next',
      expect.objectContaining({ viewers: [expect.objectContaining({ viewerId: '新场观众' })] }),
      expect.any(Function),
    );
    expect(separate.remind).toHaveBeenCalledExactlyOnceWith(
      'separate',
      expect.objectContaining({ viewers: [expect.objectContaining({ viewerId: '隔壁观众' })] }),
      expect.any(Function),
    );
  } finally {
    first.assistant.dispose();
    separate.assistant.dispose();
  }
});

it('旧单人进场记录仍可读取并使用原有摘要', () => {
  const viewer = {
    platform: 'bilibili',
    viewerId: '42',
    viewerName: null,
    identity: '舰长',
    facts: [],
  };

  const trigger = reminderTrigger.parse({ kind: 'entry', ...viewer });

  expect(trigger).toEqual({ kind: 'entry', viewers: [viewer] });
  expect(describeTrigger(trigger)).toBe('42 进场 · 舰长');
  expect(reminderPlatform(trigger)).toBe('bilibili');
});

it('熟客提醒被全局冷却拦下时不进入观众冷却', async () => {
  vi.useFakeTimers();

  const { events, remind } = setup('regular', {
    viewerFacts: (_platform, viewerId) => (viewerId === '熟客' ? ['喜欢猫'] : []),
    settings: () => ({
      ...defaultAssistantSettings,
      keywords: { enabled: true, words: ['抽奖'] },
      silence: { enabled: false, seconds: 120 },
    }),
  });

  const say = (authorId: string, text: string) =>
    events.emit('message', {
      platform: 'bilibili',
      authorId,
      authorName: authorId,
      text,
      receivedAt: Date.now(),
    });

  say('路人', '有抽奖吗');
  await vi.advanceTimersByTimeAsync(1000);
  say('熟客', '来了');
  await vi.advanceTimersByTimeAsync(60_000);
  say('熟客', '又来了');
  await vi.advanceTimersByTimeAsync(0);

  expect(remind.mock.calls.map(([, trigger]) => trigger.kind)).toEqual(['keyword', 'viewer']);
  const [, viewer] = remind.mock.calls[1];
  expect(viewer).toMatchObject({ viewerId: '熟客', text: '又来了' });

  // 真正发出后才冷却：全局冷却结束后同一观众再发言不会重复提醒。
  await vi.advanceTimersByTimeAsync(60_000);
  say('熟客', '第三次');
  await vi.advanceTimersByTimeAsync(0);
  expect(remind).toHaveBeenCalledTimes(2);
});

it('按答谢节奏设置调整普通礼物的合并窗口', async () => {
  vi.useFakeTimers();

  const fast = setup('fast', {
    settings: () => ({
      ...defaultAssistantSettings,
      gifts: { ...defaultAssistantSettings.gifts, pace: 'fast' },
    }),
  });

  const calm = setup('calm', {
    settings: () => ({
      ...defaultAssistantSettings,
      gifts: { ...defaultAssistantSettings.gifts, pace: 'calm' },
    }),
  });

  try {
    fast.sendGift('42');
    calm.sendGift('42');

    await vi.advanceTimersByTimeAsync(3000);
    expect(fast.remind).toHaveBeenCalledTimes(1);
    expect(calm.remind).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(16_999);
    expect(calm.remind).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(calm.remind).toHaveBeenCalledTimes(1);
  } finally {
    fast.assistant.dispose();
    calm.assistant.dispose();
    vi.useRealTimers();
  }
});
