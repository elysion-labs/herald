import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { ORPCError } from '@orpc/server';
import { utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';

import { voiceChunkSize } from '../shared/voice-settings.ts';
import type { VoiceResult } from '../shared/voice-settings.ts';
import type { createVoiceModels } from './voice-models.ts';

interface VoiceTarget {
  workspaceId: string;
  id: string;
}

interface Capture {
  token: string;
  target: VoiceTarget;
  worker: UtilityProcess;
  pending: boolean;
  expiry?: ReturnType<typeof setTimeout>;
}

export function createVoiceCapture(
  models: ReturnType<typeof createVoiceModels>,
  validate: (target: VoiceTarget) => void,
  onResult: (target: VoiceTarget, result: VoiceResult) => void,
  onClose: (target: VoiceTarget) => void,
) {
  let active: Capture | undefined;

  function close(capture: Capture | undefined = active) {
    if (!capture || active !== capture) {
      return;
    }

    active = undefined;
    clearTimeout(capture.expiry);
    capture.worker.kill();
    onClose(capture.target);
  }

  function expire(capture: Capture) {
    clearTimeout(capture.expiry);
    capture.expiry = setTimeout(() => close(capture), 15_000);
  }

  function receive<T>(capture: Capture, input?: Float32Array | 'stop') {
    const { worker } = capture;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(fail, 12_000);

      function cleanup() {
        clearTimeout(timer);
        worker.off('message', done);
        worker.off('exit', fail);
      }

      function done(message: T) {
        cleanup();
        resolve(message);
      }

      function fail() {
        cleanup();
        close(capture);
        reject(
          new ORPCError('INTERNAL_SERVER_ERROR', {
            message: '语音识别进程未响应，请重新开始收音。',
          }),
        );
      }

      worker.once('message', done);
      worker.once('exit', fail);

      if (input) {
        worker.postMessage(input);
      }
    });
  }

  async function processAudio(token: string, data: Float32Array | 'stop') {
    const capture = active;

    if (capture?.token !== token) {
      throw new ORPCError('CONFLICT', { message: '收音已结束' });
    }

    if (capture.pending) {
      throw new ORPCError('CONFLICT', { message: '正在处理上一段音频' });
    }

    try {
      validate(capture.target);
      capture.pending = true;
      expire(capture);
      const result = await receive<VoiceResult>(capture, data);

      if (active !== capture) {
        throw new ORPCError('CONFLICT', { message: '收音已结束' });
      }

      validate(capture.target);
      onResult(capture.target, result);

      return result;
    } catch (error) {
      close(capture);
      throw error;
    } finally {
      capture.pending = false;

      if (data === 'stop') {
        close(capture);
      }
    }
  }

  return {
    isActive: () => Boolean(active),
    close,
    closeWorkspace(workspaceId: string) {
      if (active?.target.workspaceId === workspaceId) {
        close(active);
      }
    },
    cancel(token: string) {
      if (active?.token === token) {
        close(active);
      }
    },
    async start(target: VoiceTarget, silenceMs: number, signal?: AbortSignal) {
      validate(target);

      if (active) {
        throw new ORPCError('CONFLICT', { message: '已经在收音，请先停止现有收音' });
      }

      const directories = models.installedDirectories();

      if (models.status().state !== 'ready' || !directories) {
        throw new ORPCError('PRECONDITION_FAILED', {
          message: '请先在「设置 › 语音转写」下载模型',
        });
      }

      const token = randomUUID();

      const worker = utilityProcess.fork(
        join(import.meta.dirname, 'voice-worker.js'),
        [directories.recognizer, directories.vad, String(silenceMs)],
        { serviceName: 'Herald 语音转写' },
      );

      const capture: Capture = { token, target, worker, pending: true };
      active = capture;
      worker.once('exit', () => close(capture));

      const abort = () => close(capture);
      signal?.addEventListener('abort', abort, { once: true });

      try {
        await receive<'ready'>(capture);
        signal?.throwIfAborted();
        validate(target);
        expire(capture);

        return token;
      } catch (error) {
        close(capture);
        throw error;
      } finally {
        capture.pending = false;
        signal?.removeEventListener('abort', abort);
      }
    },
    push(token: string, pcm: string) {
      const buffer = Buffer.from(pcm, 'base64');
      const byteLength = voiceChunkSize * Float32Array.BYTES_PER_ELEMENT;

      if (buffer.byteLength !== byteLength) {
        throw new ORPCError('BAD_REQUEST', { message: '音频格式不正确' });
      }

      const samples = new Float32Array(buffer.buffer, buffer.byteOffset, voiceChunkSize);

      return processAudio(token, samples);
    },
    stop: (token: string) => processAudio(token, 'stop'),
  };
}
