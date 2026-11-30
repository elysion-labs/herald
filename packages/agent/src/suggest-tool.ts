import { defineTool } from '@earendil-works/pi-coding-agent';
import { suggestToolName } from '@herald/live-assistant/suggestion';
import { Type } from 'typebox';

const item = Type.Object({
  target: Type.Optional(
    Type.String({
      maxLength: 40,
      description: '对谁说或关于什么：观众昵称或话题名，没有对象时省略',
    }),
  ),
  line: Type.String({
    minLength: 1,
    maxLength: 200,
    description: '主播可以直接说出口的一句话，口语、自然',
  }),
  reason: Type.Optional(Type.String({ maxLength: 80, description: '一句话说明为什么这么说' })),
  url: Type.Optional(
    Type.String({
      maxLength: 500,
      description:
        '话题来自网页时（热榜条目、视频、新闻等）填写来源链接，用浏览器实际打开过的地址，不要编造',
    }),
  ),
});

const note = Type.String({ maxLength: 200, description: '需要主播留意的事' });

/** 后台提醒专用：把建议以结构化形式交给主播，界面只展示这些内容。 */
export function createSuggestTool(onSuggest: () => void) {
  return defineTool({
    name: suggestToolName,
    label: '给主播的建议',
    description:
      '把建议交给主播。每条建议写清对象、一句可以直接说出口的话和简短理由；需要主播留意的事（例如没兑现的【待办】）写在 note。主播只会看到这里的内容，调用后不要再用正文重复。',
    parameters: Type.Object({
      items: Type.Array(item, { minItems: 1, maxItems: 5 }),
      note: Type.Optional(note),
    }),
    async execute(_callId, { items }) {
      onSuggest();

      return {
        content: [{ type: 'text', text: `已把 ${items.length} 条建议交给主播。` }],
        details: { count: items.length },
      };
    },
  });
}
