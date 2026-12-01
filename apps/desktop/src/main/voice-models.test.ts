import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import { createVoiceModels } from './voice-models.ts';

const archiveContent = 'abcdefghij';
const vadContent = '12345';
const legacyName = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17';

function artifact(name: string, contents: string) {
  return {
    name,
    size: contents.length,
    digest: createHash('sha256').update(contents).digest('hex'),
  };
}

const files = {
  archive: artifact('sensevoice.tar.bz2', archiveContent),
  vad: artifact('silero_vad.onnx', vadContent),
};

function openResponse(contents: string, signal: AbortSignal | null | undefined) {
  if (!signal) {
    throw new Error('下载未传入取消信号');
  }

  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(contents));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }),
  );
}

async function unpack(archive: string, directory: string) {
  expect(await readFile(archive, 'utf8')).toBe(archiveContent);
  await Promise.all(
    ['model.int8.onnx', 'tokens.txt', 'LICENSE'].map(file =>
      writeFile(join(directory, file), file),
    ),
  );
}

describe('语音模型下载', () => {
  let userData: string;

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), 'herald-voice-'));
  });

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it('暂停后在重新打开时继续下载，合并重复请求并安装', async () => {
    const fetchModel = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async (_url, init) => openResponse('abcd', init?.signal))
      .mockImplementationOnce(
        async () =>
          new Response('efghij', {
            status: 206,
            headers: { 'Content-Range': 'bytes 4-9/10' },
          }),
      )
      .mockImplementationOnce(async () => new Response(vadContent));

    const options = { files, fetchModel, unpack };
    const models = createVoiceModels(userData, options);

    expect(models.status()).toEqual({ state: 'missing' });
    expect(models.startDownload('github')).toEqual({ state: 'downloading', progress: 0 });
    expect(models.startDownload('mirror').state).toBe('downloading');
    await expect(models.remove()).rejects.toThrow('当前没有可删除的语音模型');
    await expect(models.deleteDownload()).rejects.toThrow('请先暂停下载');

    const partial = join(models.root, `.download-${legacyName}`, 'sensevoice.tar.bz2.github.part');

    await vi.waitFor(() => expect(statSync(partial, { throwIfNoEntry: false })?.size).toBe(4));
    expect(await models.pause()).toEqual({ state: 'paused', progress: 26 });

    const reopened = createVoiceModels(userData, options);
    expect(reopened.status()).toEqual({ state: 'paused', progress: 26 });
    reopened.startDownload('github');
    await vi.waitFor(() => expect(reopened.status()).toEqual({ state: 'ready' }));
    expect(fetchModel).toHaveBeenCalledTimes(3);
    expect(fetchModel.mock.calls[1]?.[1]?.headers).toEqual({ Range: 'bytes=4-' });
    expect(reopened.installedDirectories()).toEqual({
      recognizer: join(reopened.root, 'sensevoice'),
      vad: join(reopened.root, 'silero-vad'),
    });
    expect(await readFile(join(reopened.root, 'silero-vad', 'silero_vad.onnx'), 'utf8')).toBe(
      vadContent,
    );
    expect(await reopened.remove()).toEqual({ state: 'missing' });
  });

  it('将已有的识别模型和 VAD 迁移到各自的目录', async () => {
    const root = join(userData, 'voice-models');
    const legacy = join(root, legacyName);
    await mkdir(legacy, { recursive: true });
    await Promise.all(
      ['model.int8.onnx', 'tokens.txt', 'LICENSE', 'silero_vad.onnx'].map(file =>
        writeFile(join(legacy, file), file),
      ),
    );

    const models = createVoiceModels(userData);
    expect(models.status()).toEqual({ state: 'ready' });
    expect(models.installedDirectories()).toEqual({
      recognizer: join(root, 'sensevoice'),
      vad: join(root, 'silero-vad'),
    });
    expect(await readFile(join(root, 'silero-vad', 'silero_vad.onnx'), 'utf8')).toBe(
      'silero_vad.onnx',
    );
    expect(statSync(legacy, { throwIfNoEntry: false })).toBeUndefined();
  });

  it('更换下载源时复用已校验的文件，重新下载当前文件', async () => {
    const fetchModel = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => new Response(archiveContent))
      .mockImplementationOnce(async (_url, init) => openResponse('12', init?.signal))
      .mockImplementationOnce(async () => new Response(vadContent));

    const models = createVoiceModels(userData, { files, fetchModel, unpack });

    models.startDownload('github');

    const partial = join(models.root, `.download-${legacyName}`, 'silero_vad.onnx.github.part');

    await vi.waitFor(() => expect(statSync(partial, { throwIfNoEntry: false })?.size).toBe(2));
    expect(await models.pause()).toEqual({ state: 'paused', progress: 80 });
    models.startDownload('mirror');
    await vi.waitFor(() => expect(models.status().state).toBe('ready'));

    expect(fetchModel).toHaveBeenCalledTimes(3);
    expect(fetchModel.mock.calls[2]?.[0]).toBe(
      'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
    );
    expect(fetchModel.mock.calls[2]?.[1]?.headers).toBeUndefined();
  });

  it('源忽略 Range 时从完整响应重写临时文件', async () => {
    const fetchModel = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => new Response('abcd'))
      .mockImplementationOnce(async () => new Response(archiveContent))
      .mockImplementationOnce(async () => new Response(vadContent));

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const models = createVoiceModels(userData, { files, fetchModel, unpack });

    try {
      models.startDownload('github');
      await vi.waitFor(() =>
        expect(models.status()).toMatchObject({ state: 'failed', progress: 26 }),
      );
      models.startDownload('github');
      await vi.waitFor(() => expect(models.status().state).toBe('ready'));
      expect(fetchModel.mock.calls[1]?.[1]?.headers).toEqual({ Range: 'bytes=4-' });
    } finally {
      warn.mockRestore();
    }
  });

  it('拒绝追加错误的 Range，删除后清除下载进度', async () => {
    const fetchModel = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => new Response('abcd'))
      .mockImplementationOnce(
        async () =>
          new Response('uvwxyz', {
            status: 206,
            headers: { 'Content-Range': 'bytes 3-8/10' },
          }),
      );

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const models = createVoiceModels(userData, { files, fetchModel, unpack });

    try {
      models.startDownload('github');
      await vi.waitFor(() => expect(models.status().state).toBe('failed'));
      models.startDownload('github');
      await vi.waitFor(() =>
        expect(models.status()).toMatchObject({ state: 'failed', progress: 26 }),
      );
      expect(await models.deleteDownload()).toEqual({ state: 'missing' });
      expect(createVoiceModels(userData, { files }).status()).toEqual({ state: 'missing' });
    } finally {
      warn.mockRestore();
    }
  });
});
