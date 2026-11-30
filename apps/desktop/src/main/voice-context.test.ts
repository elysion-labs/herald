import { expect, it } from 'vite-plus/test';

import { createVoiceContext } from './voice-context.ts';

it('读取后保留同一批次供重试，只在提交后推进游标', () => {
  const voice = createVoiceContext();
  voice.add('assistant', ['第一句']);
  const before = voice.read('assistant');

  voice.add('assistant', ['第二句']);
  expect(voice.read('assistant')?.sentences).toEqual(['第一句', '第二句']);
  before?.commit();
  expect(voice.read('assistant')?.sentences).toEqual(['第二句']);
  voice.read('assistant')?.commit();
  expect(voice.read('assistant')).toBeUndefined();
});

it('不会把上场的转写注入新会话，也不会在关闭注入后补发旧句子', () => {
  const voice = createVoiceContext();
  voice.add('previous', ['上场内容']);

  expect(voice.read('current')).toBeUndefined();
  voice.add('current', ['本场内容']);
  expect(voice.read('previous')).toBeUndefined();
  expect(voice.read('current')?.sentences).toEqual(['本场内容']);
  voice.clear();
  expect(voice.read('current')).toBeUndefined();
});
