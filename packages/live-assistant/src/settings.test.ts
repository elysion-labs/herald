import { describe, expect, it } from 'vite-plus/test';

import {
  createAssistantSettingsFile,
  defaultAssistantSettings,
  diffAssistantSettings,
  mergeAssistantSettings,
  parseAssistantSettingsFile,
  revertAssistantSettings,
} from './settings.ts';

describe('直播助手设置文件', () => {
  it('导出后可以完整读回', () => {
    const file = createAssistantSettingsFile(defaultAssistantSettings);

    expect(file).toMatchObject({ app: 'herald', kind: 'assistant-settings', version: 1 });
    expect(parseAssistantSettingsFile(JSON.stringify(file))).toEqual(defaultAssistantSettings);
  });

  it('用默认值补全旧文件缺少的设置和子项', () => {
    const file = {
      ...createAssistantSettingsFile(defaultAssistantSettings),
      settings: { gifts: { minValue: 20 } },
    };

    expect(parseAssistantSettingsFile(JSON.stringify(file))).toEqual({
      ...defaultAssistantSettings,
      gifts: { ...defaultAssistantSettings.gifts, minValue: 20 },
    });
  });

  it('报告文件头、设置值和未知字段错误', () => {
    const file = createAssistantSettingsFile(defaultAssistantSettings);

    expect(() => parseAssistantSettingsFile('invalid')).toThrow('JSON');
    expect(() => parseAssistantSettingsFile(JSON.stringify({ ...file, version: 2 }))).toThrow(
      '版本',
    );
    expect(() => parseAssistantSettingsFile(JSON.stringify({ ...file, app: 'other' }))).toThrow(
      'Herald',
    );
    expect(() => parseAssistantSettingsFile(JSON.stringify({ ...file, kind: 'other' }))).toThrow(
      '直播助手',
    );
    expect(() =>
      parseAssistantSettingsFile(
        JSON.stringify({
          ...file,
          settings: { silence: { seconds: 1 }, gifts: { pace: 'unknown' } },
        }),
      ),
    ).toThrow(/(?=.*冷场提醒.*30.*1800)(?=.*答谢节奏)/u);
    expect(() =>
      parseAssistantSettingsFile(
        JSON.stringify({ ...file, settings: { gifts: { secret: true } } }),
      ),
    ).toThrow('gifts.secret');
    expect(() =>
      parseAssistantSettingsFile(JSON.stringify({ ...file, settings: { heat: null } })),
    ).toThrow('热度变化');
    expect(() =>
      parseAssistantSettingsFile(
        JSON.stringify({ ...file, settings: { voice: { inject: '开' } } }),
      ),
    ).toThrow('注入语音转写');
  });
});

describe('直播助手设置变更', () => {
  it('对子对象做部分更新，保留原值并替换数组', () => {
    const current = mergeAssistantSettings(defaultAssistantSettings, {
      gifts: { pace: 'calm' },
      memoryViewers: { cooldownMinutes: 50 },
      keywords: { words: ['旧词'] },
    });

    expect(
      mergeAssistantSettings(current, {
        gifts: { enabled: false },
        memoryViewers: { enabled: false },
        keywords: { words: [] },
      }),
    ).toEqual({
      ...current,
      gifts: { ...current.gifts, enabled: false },
      memoryViewers: { ...current.memoryViewers, enabled: false },
      keywords: { ...current.keywords, words: [] },
    });
    expect(() => mergeAssistantSettings(current, { gifts: { minValue: -1 } })).toThrow(
      '礼物最低金额',
    );
  });

  it('只列出实际变动的子项，相同数组按内容比较', () => {
    const next = mergeAssistantSettings(defaultAssistantSettings, {
      gifts: { enabled: false },
      cooldownSeconds: 180,
    });

    expect(diffAssistantSettings(defaultAssistantSettings, next)).toEqual([
      { field: 'gifts.enabled', before: true, after: false },
      { field: 'cooldownSeconds', before: 60, after: 180 },
    ]);
  });

  it('只恢复本次调整涉及的字段，指出会覆盖的后续改动', () => {
    const before = mergeAssistantSettings(defaultAssistantSettings, {
      keywords: { words: ['上舰'] },
    });

    const after = mergeAssistantSettings(before, {
      gifts: { enabled: false },
      keywords: { words: [] },
      cooldownSeconds: 120,
    });

    const current = mergeAssistantSettings(after, {
      gifts: { pace: 'calm' },
      keywords: { enabled: true, words: ['抽奖'] },
      cooldownSeconds: 180,
    });

    const reverted = revertAssistantSettings(current, diffAssistantSettings(before, after));

    expect(reverted).toEqual({
      settings: mergeAssistantSettings(before, {
        gifts: { pace: 'calm' },
        keywords: { enabled: true },
      }),
      overwritten: ['keywords.words', 'cooldownSeconds'],
    });
  });
});
