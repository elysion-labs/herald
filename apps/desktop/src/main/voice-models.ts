import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

import { ORPCError } from '@orpc/server';

const run = promisify(execFile);
const release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';

const senseVoice = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17';

const vadFile = 'silero_vad.onnx';
const recognizerFiles = ['model.int8.onnx', 'tokens.txt', 'LICENSE'];

const archive = {
  name: `${senseVoice}.tar.bz2`,
  size: 163002883,
  digest: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e',
};

const vad = {
  name: vadFile,
  size: 643854,
  digest: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
};

const totalBytes = archive.size + vad.size;

type ModelStatus =
  | { state: 'missing' | 'ready' | 'deleting' }
  | { state: 'downloading'; progress: number }
  | { state: 'failed'; error: string };

async function download(
  file: typeof archive,
  directory: string,
  progress: (bytes: number) => void,
) {
  const response = await fetch(`${release}/${file.name}`, {
    signal: AbortSignal.timeout(20 * 60_000),
  });

  if (!response.ok || !response.body) {
    throw new Error(`模型下载失败（HTTP ${response.status}）`);
  }

  const hash = createHash('sha256');
  let size = 0;

  const verify = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;

      if (size > file.size) {
        callback(new Error('模型文件大小不匹配'));

        return;
      }

      hash.update(chunk);
      progress(chunk.length);
      callback(null, chunk);
    },
  });

  await pipeline(response.body, verify, createWriteStream(join(directory, file.name)));

  if (size !== file.size || hash.digest('hex') !== file.digest) {
    throw new Error('模型文件校验失败');
  }
}

async function installModel(staging: string, progress: (bytes: number) => void) {
  await download(archive, staging, progress);
  await download(vad, staging, progress);
  const archivePath = join(staging, archive.name);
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
  await rm(archivePath);
}

export function createVoiceModels(userData: string, install = installModel) {
  const root = join(userData, 'voice-models');
  const directory = join(root, senseVoice);
  let operation: ModelStatus | undefined;

  const installed = () =>
    [vadFile, ...recognizerFiles].every(file => existsSync(join(directory, file)));

  const status = (): ModelStatus => operation ?? { state: installed() ? 'ready' : 'missing' };

  async function installInPlace() {
    await mkdir(root, { recursive: true });
    const staging = await mkdtemp(join(root, '.download-'));
    let received = 0;

    try {
      await install(staging, bytes => {
        received += bytes;
        operation = {
          state: 'downloading',
          progress: Math.min(100, Math.floor((received * 100) / totalBytes)),
        };
      });
      await rm(directory, { recursive: true, force: true });
      await rename(staging, directory);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  return {
    directory,
    status,
    async startDownload() {
      if (!['missing', 'failed'].includes(status().state)) {
        return status();
      }

      operation = { state: 'downloading', progress: 0 };

      try {
        await installInPlace();
        operation = undefined;
      } catch (error) {
        console.warn('安装语音转写模型失败', error);
        operation = { state: 'failed', error: '模型安装失败，请检查网络和磁盘空间后重试。' };
      }

      return status();
    },
    async remove() {
      if (status().state !== 'ready') {
        throw new ORPCError('CONFLICT', { message: '当前没有可删除的语音模型' });
      }

      operation = { state: 'deleting' };

      try {
        await rm(directory, { recursive: true });
      } catch (error) {
        throw new ORPCError('INTERNAL_SERVER_ERROR', { message: '无法删除语音模型', cause: error });
      } finally {
        operation = undefined;
      }

      return status();
    },
  };
}
