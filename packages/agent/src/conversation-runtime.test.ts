import type { createMemoryAgentTools } from '@herald/memory-tool';
import { describe, expect, it, vi } from 'vite-plus/test';

type VerifyEvidence = Parameters<typeof createMemoryAgentTools>[0]['verifyEvidence'];

const agent = vi.hoisted(() => ({
  /** 每次运行发出的提醒内容。 */
  prompts: [] as string[],
  /** 依次决定每次运行模型的结果。 */
  outcomes: [] as ('error' | 'skip' | 'reply')[],
  verifyEvidence: undefined as VerifyEvidence | undefined,
}));

vi.mock(import('@herald/memory-tool'), async importOriginal => {
  const original = await importOriginal();

  return {
    ...original,
    createMemoryAgentTools(options) {
      agent.verifyEvidence = options.verifyEvidence;

      return original.createMemoryAgentTools(options);
    },
  };
});

vi.mock('./index.ts', () => ({
  createLiveAgent: () => {
    const outcome = agent.outcomes.shift() ?? 'reply';
    const listeners = new Set<(event: { type: 'agent_end' }) => void>();

    const message = {
      role: 'assistant',
      stopReason: outcome === 'error' ? 'error' : 'stop',
      content: [{ type: 'text', text: outcome === 'skip' ? 'SKIP' : '提醒主播' }],
    };

    const session = {
      messages: [] as unknown[],
      sessionManager: {
        getLeafId: () => 'leaf',
        branch() {},
        resetLeaf() {},
        appendCustomEntry() {},
      },
      subscribe(listener: (event: { type: 'agent_end' }) => void) {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
      dispose() {},
      async sendCustomMessage(
        { content }: { content: string },
        options?: { triggerTurn?: boolean },
      ) {
        agent.prompts.push(content);

        if (options?.triggerTurn) {
          await session.prompt(content);
        }
      },
      async prompt(_text: string) {
        session.messages.push(message);

        // 模拟一次调用中先结束又重试，应用只应收到一次结束事件。
        for (const listener of listeners) {
          listener({ type: 'agent_end' });
          listener({ type: 'agent_end' });
        }
      },
      async waitForIdle() {},
    };

    return Promise.resolve({ session, expandSkills: (text: string) => text });
  },
}));

const { createConversationRuntime } = await import('./conversation-runtime.ts');

function setup(
  hasConfiguredAuth = true,
  readVoice?: Parameters<typeof createConversationRuntime>[0]['readVoice'],
) {
  const rows = ['弹幕甲', '弹幕乙'];
  let cursor = 0;
  const onRunEnd = vi.fn();

  const runtime = createConversationRuntime({
    store: { open: () => undefined } as never,
    agentDir: '',
    conversation: id => ({ id, mode: 'assistant', liveStartedAt: 1 }),
    currentModel: () =>
      Promise.resolve({
        modelRuntime: { hasConfiguredAuth: () => hasConfiguredAuth },
        model: { provider: 'test' },
      } as never),
    agentSettings: () => ({}),
    memory: { digest: () => undefined } as never,
    danmaku: { find: () => undefined } as never,
    platforms: () => ['bilibili'],
    room: () => undefined,
    readDanmaku() {
      const read = cursor;
      const fresh = rows.slice(read);

      return {
        count: fresh.length,
        text: JSON.stringify(fresh),
        commit() {
          cursor = rows.length;
        },
      };
    },
    readVoice,
    rename() {},
    onRunEnd,
  });

  return { runtime, onRunEnd, cursor: () => cursor, push: (text: string) => rows.push(text) };
}

const trigger = {
  kind: 'keyword',
  platform: 'bilibili',
  keyword: '抽奖',
  viewerName: '观众',
  text: '抽奖吗',
} as never;

describe('reminder danmaku cursor', () => {
  it('keeps the batch for a retry after the model fails', async () => {
    const { runtime, cursor, push, onRunEnd } = setup();
    agent.prompts.length = 0;
    agent.outcomes.push('error', 'skip', 'reply');

    await expect(runtime.remind('a', trigger, [], () => undefined)).rejects.toThrow('模型调用失败');
    expect(cursor()).toBe(0);

    // 失败后没有新弹幕，重试仍应带上同一批弹幕。
    await expect(runtime.remind('a', trigger, [], () => undefined)).resolves.toEqual({
      delivered: false,
    });
    expect(agent.prompts[1]).toContain('弹幕甲');
    expect(agent.prompts[1]).toContain('弹幕乙');
    expect(cursor()).toBe(2);

    // SKIP 也算处理完成，下次只读到之后的新弹幕。
    push('弹幕丙');
    await runtime.remind('a', trigger, [], () => undefined);
    expect(agent.prompts[2]).toContain('弹幕丙');
    expect(agent.prompts[2]).not.toContain('弹幕甲');
    expect(cursor()).toBe(3);
    expect(onRunEnd.mock.calls).toEqual([
      [{ type: 'reminder', kind: 'keyword', delivered: false }],
      [{ type: 'reminder', kind: 'keyword', delivered: false }],
      [{ type: 'reminder', kind: 'keyword', delivered: true }],
    ]);
  });
});

describe('Agent 运行结束事件', () => {
  const input = { text: '你好', images: [], streamerText: '你好', fallbackTitle: '你好' };

  it('每次聊天调用只发一次结束事件', async () => {
    const { runtime, onRunEnd } = setup();

    await runtime.send('a', input, [], () => undefined);

    expect(onRunEnd.mock.calls).toEqual([[{ type: 'conversation' }]]);
  });

  it('模型凭证缺失时没有实际运行，不发送结束事件', async () => {
    const { runtime, onRunEnd } = setup(false);

    await expect(runtime.send('a', input, [], () => undefined)).rejects.toThrow(
      '请在设置中配置模型凭证',
    );

    expect(onRunEnd).not.toHaveBeenCalled();
  });
});

it('把主播语音追加到触发轮次，失败保留并在成功后确认消费', async () => {
  const commit = vi.fn();
  const { runtime } = setup(true, () => ({ sentences: ['明天给大家开箱'], commit }));
  agent.prompts.length = 0;
  agent.outcomes.push('error', 'reply');

  await expect(runtime.remind('a', { kind: 'voice' }, [], () => {})).rejects.toThrow(
    '模型调用失败',
  );
  expect(commit).not.toHaveBeenCalled();
  await runtime.remind('a', { kind: 'voice' }, [], () => {});
  expect(agent.prompts.filter(prompt => prompt.startsWith('【主播语音】'))).toEqual([
    expect.stringContaining('明天给大家开箱'),
    expect.stringContaining('明天给大家开箱'),
  ]);
  expect(commit).toHaveBeenCalledOnce();
});

it('记忆工具接受本轮语音原文，拒绝改写和与引文分开的 UID', async () => {
  const { runtime } = setup(true, () => ({
    sentences: ['明天给大家开箱', '观众 UID 456'],
    commit() {},
  }));

  await runtime.remind('a', { kind: 'voice' }, [], () => {});
  const verify = agent.verifyEvidence;
  const fact = '明天开箱';

  expect(verify?.({ fact, quote: '明天给大家开箱' }, 'streamer', undefined)).toMatchObject({
    type: 'streamer',
  });
  expect(verify?.({ fact, quote: '明天我们开箱' }, 'streamer', undefined)).toBeUndefined();
  expect(
    verify?.({ fact, quote: '明天给大家开箱', viewerId: '456' }, 'streamer', 'bilibili'),
  ).toBeUndefined();
});
