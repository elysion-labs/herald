import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import { createVoiceModels } from './voice-models.ts';

function deferred() {
  let finish!: () => void;

  const promise = new Promise<void>(resolve => {
    finish = resolve;
  });

  return { promise, resolve: finish };
}

describe('语音模型安装状态', () => {
  let userData: string;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), 'herald-voice-'));
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it('手动下载时报告进度并合并重复操作，安装后可重新读取和删除', async () => {
    const gate = deferred();
    const entered = deferred();

    const install = vi.fn(async (directory: string, progress: (bytes: number) => void) => {
      progress(67_400_000);
      entered.resolve();
      await gate.promise;
      await Promise.all(
        [
          'encoder.int8.onnx',
          'decoder.onnx',
          'joiner.int8.onnx',
          'tokens.txt',
          'silero_vad.onnx',
        ].map(file => writeFile(join(directory, file), file)),
      );
    });

    const models = createVoiceModels(userData, install);

    expect(models.status()).toEqual({ state: 'missing' });
    expect(install).not.toHaveBeenCalled();
    const download = models.startDownload();
    await entered.promise;
    expect(await models.startDownload()).toEqual({ state: 'downloading', progress: 50 });
    await expect(models.remove()).rejects.toThrow('当前没有可删除的语音模型');
    gate.resolve();
    expect(await download).toEqual({ state: 'ready' });
    expect(install).toHaveBeenCalledOnce();

    const reopened = createVoiceModels(userData);
    expect(reopened.status()).toEqual({ state: 'ready' });
    expect(await reopened.remove()).toEqual({ state: 'missing' });
  });

  it('安装失败后不暴露部分文件，并允许再次下载', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const install = vi.fn(async (directory: string) => {
        await writeFile(join(directory, 'silero_vad.onnx'), 'partial');
        throw new Error('下载中断');
      });

      const models = createVoiceModels(userData, install);

      expect(await models.startDownload()).toMatchObject({ state: 'failed' });
      expect(createVoiceModels(userData).status()).toEqual({ state: 'missing' });
      expect(await models.startDownload()).toMatchObject({ state: 'failed' });
      expect(install).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });
});
