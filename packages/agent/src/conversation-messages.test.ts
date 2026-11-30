import { randomUUID } from 'node:crypto';

import { expect, it, vi } from 'vite-plus/test';

import { readConversationHistory, subscribeToReplies } from './conversation-messages.ts';
import type { AgentSession } from './conversation-messages.ts';

const settingsChange = {
  changeId: randomUUID(),
  changes: [{ field: 'silence.seconds', before: 120, after: 180 }],
};

const toolCall = {
  type: 'toolCall',
  id: 'update',
  name: 'update_assistant_settings',
  arguments: { silence: { seconds: 180 } },
};

const message = { role: 'assistant', content: [toolCall] };

it('实时回复和已保存的会话都包含设置变更', () => {
  const publish = vi.fn();
  type Listener = Parameters<AgentSession['subscribe']>[0];
  let listener: Listener | undefined;

  const session = {
    subscribe(callback: Listener) {
      listener = callback;

      return () => {
        listener = undefined;
      };
    },
  } as AgentSession;

  const unsubscribe = subscribeToReplies(session, publish, () => undefined);
  listener?.({ type: 'message_start', message } as never);
  listener?.({
    type: 'tool_execution_end',
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    isError: false,
    result: { details: settingsChange },
  });
  unsubscribe();

  const expectedTraces = [{ name: toolCall.name, failed: false, settingsChange }];

  expect(publish).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ traces: [expect.objectContaining(expectedTraces[0])] }),
  ]);

  const history = readConversationHistory([
    { id: 'assistant', type: 'message', message },
    {
      id: 'result',
      type: 'message',
      message: {
        role: 'toolResult',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        isError: false,
        details: settingsChange,
      },
    },
  ] as never);

  expect(history[0].traces).toMatchObject(expectedTraces);
});
