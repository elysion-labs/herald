import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { copyFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

import { ORPCError } from '@orpc/server';

import type { VoiceDownloadSource } from '../shared/voice-settings.ts';

const run = promisify(execFile);
const release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const sources = { github: release, mirror: `https://gh-proxy.com/${release}` };
const otherSource = { github: 'mirror', mirror: 'github' } as const;

const senseVoice = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17';
const vadFile = 'silero_vad.onnx';
const recognizerFiles = ['model.int8.onnx', 'tokens.txt', 'LICENSE'];

const modelFiles = {
  archive: {
    name: `${senseVoice}.tar.bz2`,
    size: 163002883,
    digest: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e',
  },
  vad: {
    name: vadFile,
    size: 643854,
    digest: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
  },
};

type ModelFile = typeof modelFiles.archive;

type ModelStatus =
  | { state: 'missing' | 'ready' | 'deleting' | 'pausing' | 'installing' }
  | { state: 'downloading' | 'paused'; progress: number }
  | { state: 'failed'; progress: number; error: string };

const fileSize = (path: string) => statSync(path, { throwIfNoEntry: false })?.size ?? 0;
const partPath = (path: string, source: VoiceDownloadSource) => `${path}.${source}.part`;

async function matchesFile(path: string, file: ModelFile, signal: AbortSignal) {
  if (fileSize(path) !== file.size) {
    return false;
  }

  const hash = createHash('sha256');

  for await (const chunk of createReadStream(path, { signal })) {
    hash.update(chunk);
  }

  return hash.digest('hex') === file.digest;
}

async function download(
  file: ModelFile,
  path: string,
  source: VoiceDownloadSource,
  signal: AbortSignal,
  report: (bytes: number) => void,
  fetchModel: typeof fetch,
) {
  if (await matchesFile(path, file, signal)) {
    return;
  }

  const partial = partPath(path, source);
  await rm(partPath(path, otherSource[source]), { force: true });
  let offset = fileSize(partial);

  if (offset === file.size && (await matchesFile(partial, file, signal))) {
    await rename(partial, path);

    return;
  }

  if (offset >= file.size) {
    await rm(partial, { force: true });
    offset = 0;
  }

  report(offset);
  const transferSignal = AbortSignal.any([signal, AbortSignal.timeout(20 * 60_000)]);

  const response = await fetchModel(`${sources[source]}/${file.name}`, {
    headers: offset ? { Range: `bytes=${offset}-` } : undefined,
    signal: transferSignal,
  });

  await writeResponse(response, partial, file.size, offset, transferSignal, report);

  if (fileSize(partial) < file.size) {
    throw new Error('模型文件尚未下载完整');
  }

  if (!(await matchesFile(partial, file, signal))) {
    await rm(partial, { force: true });
    throw new Error('模型文件校验失败');
  }

  await rename(partial, path);
}

async function writeResponse(
  response: Response,
  partial: string,
  size: number,
  offset: number,
  signal: AbortSignal,
  report: (bytes: number) => void,
) {
  const expectedRange = `bytes ${offset}-${size - 1}/${size}`;

  const isPartial =
    offset > 0 &&
    response.status === 206 &&
    response.headers.get('content-range') === expectedRange;

  if (!response.body || (response.status !== 200 && !isPartial)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`模型下载响应无效（HTTP ${response.status}）`);
  }

  let received = isPartial ? offset : 0;
  report(received);

  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;

      if (received > size) {
        callback(new Error('模型文件大小不匹配'));

        return;
      }

      report(received);
      callback(null, chunk);
    },
  });

  await pipeline(
    response.body,
    limit,
    createWriteStream(partial, { flags: isPartial ? 'a' : 'w' }),
    { signal },
  );
}

async function unpackModel(archivePath: string, staging: string) {
  // 校验固定版本的归档后，只解压模型、词表和许可证。
  await run(
    'tar',
    [
      '-xf',
      archivePath,
      '-C',
      staging,
      '--strip-components',
      '1',
      ...recognizerFiles.map(file => `${senseVoice}/${file}`),
    ],
    { windowsHide: true },
  );
}

export function createVoiceModels(
  userData: string,
  { files = modelFiles, fetchModel = fetch, unpack = unpackModel } = {},
) {
  const root = join(userData, 'voice-models');
  const legacyDirectory = join(root, senseVoice);

  const layout = (parent: string) => ({
    recognizer: join(parent, 'sensevoice'),
    vad: join(parent, 'silero-vad'),
  });

  const directories = layout(root);
  const legacy = { recognizer: legacyDirectory, vad: legacyDirectory };
  const downloads = join(root, `.download-${senseVoice}`);
  const artifacts = [files.archive, files.vad];
  const totalBytes = artifacts.reduce((total, file) => total + file.size, 0);
  let operation: ModelStatus | undefined;
  let active: { controller: AbortController; task: Promise<ModelStatus> } | undefined;

  const progress = (bytes: number) => Math.min(100, Math.floor((bytes * 100) / totalBytes));

  const savedProgress = () =>
    progress(
      artifacts.reduce((total, file) => {
        const path = join(downloads, file.name);

        const received = Math.max(
          fileSize(path),
          fileSize(partPath(path, 'github')),
          fileSize(partPath(path, 'mirror')),
        );

        return total + Math.min(received, file.size);
      }, 0),
    );

  const installedAt = (paths: typeof directories) =>
    existsSync(join(paths.vad, vadFile)) &&
    recognizerFiles.every(file => existsSync(join(paths.recognizer, file)));

  if (!installedAt(directories) && installedAt(legacy)) {
    try {
      const staging = mkdtempSync(join(root, '.migrate-'));
      const next = layout(staging);

      try {
        mkdirSync(next.recognizer);
        mkdirSync(next.vad);

        for (const file of recognizerFiles) {
          copyFileSync(join(legacy.recognizer, file), join(next.recognizer, file));
        }

        copyFileSync(join(legacy.vad, vadFile), join(next.vad, vadFile));

        for (const model of ['recognizer', 'vad'] as const) {
          rmSync(directories[model], { recursive: true, force: true });
          renameSync(next[model], directories[model]);
        }

        rmSync(legacyDirectory, { recursive: true });
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    } catch (error) {
      console.warn('无法迁移语音模型目录，继续使用已有模型', error);
    }
  }

  function installedDirectories() {
    if (installedAt(directories)) {
      return directories;
    }

    if (installedAt(legacy)) {
      return legacy;
    }
  }

  function status(): ModelStatus {
    if (operation) {
      return operation;
    }

    if (installedDirectories()) {
      return { state: 'ready' };
    }

    return existsSync(downloads)
      ? { state: 'paused', progress: savedProgress() }
      : { state: 'missing' };
  }

  async function install(source: VoiceDownloadSource, signal: AbortSignal): Promise<ModelStatus> {
    try {
      await mkdir(downloads, { recursive: true });
      let completed = 0;

      for (const file of artifacts) {
        signal.throwIfAborted();
        await download(
          file,
          join(downloads, file.name),
          source,
          signal,
          bytes => {
            if (!signal.aborted) {
              operation = { state: 'downloading', progress: progress(completed + bytes) };
            }
          },
          fetchModel,
        );
        completed += file.size;
      }

      signal.throwIfAborted();
      operation = { state: 'installing' };
      const staging = await mkdtemp(join(root, '.install-'));
      const next = layout(staging);

      try {
        await mkdir(next.recognizer);
        await mkdir(next.vad);
        await unpack(join(downloads, files.archive.name), next.recognizer);
        await copyFile(join(downloads, files.vad.name), join(next.vad, vadFile));

        for (const model of ['recognizer', 'vad'] as const) {
          await rm(directories[model], { recursive: true, force: true });
          await rename(next[model], directories[model]);
        }
      } finally {
        await rm(staging, { recursive: true, force: true });
      }

      await rm(downloads, { recursive: true, force: true }).catch(error => {
        console.warn('无法清理已安装语音模型的下载文件', error);
      });
      operation = undefined;
    } catch (error) {
      if (signal.aborted) {
        operation = { state: 'paused', progress: savedProgress() };
      } else {
        console.warn('安装语音转写模型失败', error);
        operation = {
          state: 'failed',
          progress: savedProgress(),
          error: '模型下载或安装失败，请检查下载源、网络和磁盘空间后重试。',
        };
      }
    } finally {
      active = undefined;
    }

    return status();
  }

  return {
    root,
    installedDirectories,
    status,
    startDownload(source: VoiceDownloadSource) {
      const current = status();

      if (!['missing', 'paused', 'failed'].includes(current.state)) {
        return current;
      }

      const controller = new AbortController();
      operation = { state: 'downloading', progress: 'progress' in current ? current.progress : 0 };
      active = { controller, task: install(source, controller.signal) };

      return status();
    },
    async pause() {
      if (operation?.state === 'downloading' && active) {
        operation = { state: 'pausing' };
        active.controller.abort();

        return active.task;
      }

      return status();
    },
    async deleteDownload() {
      const current = status();

      if (current.state !== 'paused' && current.state !== 'failed') {
        throw new ORPCError('CONFLICT', { message: '请先暂停下载' });
      }

      operation = { state: 'deleting' };

      try {
        await rm(downloads, { recursive: true, force: true });
        operation = undefined;
      } catch (error) {
        operation = current;
        throw new ORPCError('INTERNAL_SERVER_ERROR', { message: '无法删除下载文件', cause: error });
      }

      return status();
    },
    async remove() {
      if (status().state !== 'ready') {
        throw new ORPCError('CONFLICT', { message: '当前没有可删除的语音模型' });
      }

      operation = { state: 'deleting' };

      try {
        await rm(downloads, { recursive: true, force: true });
        await rm(directories.recognizer, { recursive: true, force: true });
        await rm(directories.vad, { recursive: true, force: true });
        await rm(legacyDirectory, { recursive: true, force: true });
      } catch (error) {
        throw new ORPCError('INTERNAL_SERVER_ERROR', { message: '无法删除语音模型', cause: error });
      } finally {
        operation = undefined;
      }

      return status();
    },
  };
}
