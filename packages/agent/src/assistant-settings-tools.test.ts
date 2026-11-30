import { defaultAssistantSettings } from '@herald/live-assistant/settings';
import { Check } from 'typebox/value';
import { describe, expect, it, vi } from 'vite-plus/test';

import { createAssistantSettingsTools } from './assistant-settings-tools.ts';

describe('直播助手设置工具', () => {
  it('返回设置及中文字段说明，并使用同一套部分更新规则', async () => {
    const changes = [
      { field: 'gifts.enabled', before: true, after: false },
      { field: 'voice.inject', before: true, after: false },
    ] as const;

    const access = {
      get: () => defaultAssistantSettings,
      update: vi.fn(() => ({ changeId: 'change', changes: [...changes] })),
    };

    const [get, update] = createAssistantSettingsTools(access, 'session', true);
    const patch = { gifts: { enabled: false }, voice: { inject: false } };

    const result = await get.execute('get', {}, undefined, undefined, {} as never);
    expect(result.details).toMatchObject({
      settings: defaultAssistantSettings,
      fields: {
        'gifts.enabled': { label: '礼物答谢' },
        'voice.inject': { label: '注入语音转写' },
        'voice.autoThink': { label: '句尾自动思考' },
      },
    });
    expect(Check(update.parameters, patch)).toBe(true);
    expect(Check(update.parameters, { gifts: { token: 'secret' } })).toBe(false);
    expect(Check(update.parameters, { voice: { microphone: 'demo' } })).toBe(false);

    await expect(
      update.execute('update', patch, undefined, undefined, {} as never),
    ).resolves.toMatchObject({
      details: { changeId: 'change', changes },
    });
    expect(access.update).toHaveBeenCalledWith('session', patch);
    await expect(
      update.execute('invalid', { silence: { seconds: 1 } }, undefined, undefined, {} as never),
    ).rejects.toThrow('冷场提醒');
    expect(access.update).toHaveBeenCalledTimes(1);
  });

  it('后台提醒可读取设置，尝试写入时拒绝修改', async () => {
    const access = { get: () => defaultAssistantSettings, update: vi.fn() };
    const [get, update] = createAssistantSettingsTools(access, 'session', false);

    await expect(get.execute('get', {}, undefined, undefined, {} as never)).resolves.toBeDefined();
    await expect(
      update.execute('update', { gifts: { enabled: false } }, undefined, undefined, {} as never),
    ).rejects.toThrow('主播');
    expect(access.update).not.toHaveBeenCalled();
  });
});
