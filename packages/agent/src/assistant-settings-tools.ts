import { defineTool } from '@earendil-works/pi-coding-agent';
import {
  assistantSettingFields,
  assistantSettingsUpdate,
  parseAssistantSettingsUpdate,
} from '@herald/live-assistant/settings';
import type {
  AssistantSettingChange,
  AssistantSettings,
  AssistantSettingsUpdate,
} from '@herald/live-assistant/settings';
import { Type } from 'typebox';

export interface AssistantSettingsAccess {
  get: () => AssistantSettings;
  update: (
    conversationId: string,
    update: AssistantSettingsUpdate,
  ) => {
    changeId: string | null;
    changes: AssistantSettingChange[];
  };
}

export const updateAssistantSettingsToolName = 'update_assistant_settings';

const { properties, additionalProperties } = assistantSettingsUpdate.toJSONSchema({
  io: 'input',
  target: 'draft-07',
});

export function createAssistantSettingsTools(
  access: AssistantSettingsAccess,
  conversationId: string,
  hasStreamerMessage: boolean,
) {
  return [
    defineTool({
      name: 'get_assistant_settings',
      label: '读取直播助手设置',
      description: '读取当前工作区的直播助手设置，以及各项的中文含义和取值范围。',
      parameters: Type.Object({}, { additionalProperties: false }),
      async execute() {
        const result = { settings: access.get(), fields: assistantSettingFields };

        return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
      },
    }),
    defineTool({
      name: updateAssistantSettingsToolName,
      label: '更新直播助手设置',
      description:
        '只在主播明确要求时修改当前工作区的直播助手设置。只提交要修改的字段，嵌套设置按子项更新。修改后简短告知主播改了什么。',
      parameters: Type.Unsafe({ type: 'object', properties, additionalProperties }),
      executionMode: 'sequential',
      async execute(_callId, input, signal) {
        signal?.throwIfAborted();

        if (!hasStreamerMessage) {
          throw new Error('请在主播明确提出修改要求的对话中更新直播助手设置');
        }

        const result = access.update(conversationId, parseAssistantSettingsUpdate(input));

        const changes = result.changes.map(change => ({
          ...change,
          label: assistantSettingFields[change.field].label,
        }));

        return {
          content: [
            {
              type: 'text',
              text: changes.length ? JSON.stringify({ changes }) : '设置已是指定的值。',
            },
          ],
          details: result,
        };
      },
    }),
  ] as const;
}
