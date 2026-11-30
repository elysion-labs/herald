import { expect, it } from 'vite-plus/test';

import { reminderPrompt } from './prompt.ts';
import { parseSuggestion, suggestToolName } from './suggestion.ts';

it('合并多次 suggest 调用，跳过还没写出话术的条目', () => {
  const suggestion = parseSuggestion([
    JSON.stringify({
      items: [
        { target: '椰绒绒', line: '椰绒绒，第一次见你说话', reason: '老粉第一次发言' },
        { target: '西琳' },
      ],
    }),
    '{"items": [{"line": "大家晚上好',
    JSON.stringify({
      items: [{ line: '  欢迎新来的朋友  ', target: ' ' }],
      note: '星星瓶子还没兑现',
    }),
  ]);

  expect(suggestion).toEqual({
    items: [
      { target: '椰绒绒', line: '椰绒绒，第一次见你说话', reason: '老粉第一次发言' },
      { target: undefined, line: '欢迎新来的朋友', reason: undefined },
    ],
    note: '星星瓶子还没兑现',
  });
});

it('没有话术也没有提醒时返回 undefined', () => {
  expect(parseSuggestion([])).toBeUndefined();
  expect(parseSuggestion(['{"items": []}', 'not json'])).toBeUndefined();
});

it('提醒要求通过 suggest 提交，下播复盘仍写正文', () => {
  const silence = reminderPrompt({ kind: 'silence', seconds: 90 }, '[]');
  expect(silence).toContain(`用 ${suggestToolName} 工具提交给主播`);
  expect(silence).toContain('只回复 SKIP');

  const liveStart = reminderPrompt({ kind: 'liveStart', startedAt: 0 }, '[]');
  expect(liveStart).toContain(`用 ${suggestToolName} 工具提交给主播`);
  expect(liveStart).not.toContain('SKIP');

  const liveEnd = reminderPrompt({ kind: 'liveEnd', startedAt: 0, endedAt: 1 }, '[]');
  expect(liveEnd).toContain('复盘直接写给主播看');
  expect(liveEnd).toContain(`用 suggest 提交下一场`);
});

it('keeps http source links and drops unsafe ones', () => {
  const suggestion = parseSuggestion([
    JSON.stringify({
      items: [
        { target: '热榜', line: '聊聊热榜', url: 'https://www.douyin.com/hot/1' },
        { line: '别点', url: 'javascript:alert(1)' },
        { line: '坏链接', url: 'not a url' },
      ],
    }),
  ]);

  expect(suggestion?.items.map(item => item.url)).toEqual([
    'https://www.douyin.com/hot/1',
    undefined,
    undefined,
  ]);
});
