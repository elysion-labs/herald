import { describe, expect, it, vi } from 'vite-plus/test';

const agent = vi.hoisted(() => ({
  /** 每次运行发出的提醒内容。 */
  prompts: [] as string[],
  /** 依次决定每次运行模型的结果。 */
  outcomes: [] as ('error' | 'skip' | 'reply')[],
}));

vi.mock('./index.ts', () => ({
  createLiveAgent: () => {
    const outcome = agent.outcomes.shift() ?? 'reply';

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
      subscribe: () => () => undefined,
      dispose() {},
      async sendCustomMessage({ content }: { content: string }) {
        agent.prompts.push(content);
        session.messages.push(message);
      },
      async waitForIdle() {},
    };

    return Promise.resolve({ session });
  },
}));

const { createConversationRuntime } = await import('./conversation-runtime.ts');

function setup() {
  const rows = ['弹幕甲', '弹幕乙'];
  let cursor = 0;

  const runtime = createConversationRuntime({
    store: { open: () => undefined } as never,
    agentDir: '',
    conversation: id => ({ id, mode: 'assistant', liveStartedAt: 1 }),
    currentModel: () =>
      Promise.resolve({
        modelRuntime: { hasConfiguredAuth: () => true },
        model: { provider: 'test' },
      } as never),
    agentSettings: () => ({}),
    memory: { digest: () => undefined } as never,
    danmaku: {} as never,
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
    rename() {},
  });

  return { runtime, cursor: () => cursor, push: (text: string) => rows.push(text) };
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
    const { runtime, cursor, push } = setup();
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
  });
});
