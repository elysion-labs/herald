import { ORPCError } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Mic, MicOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { InputGroupButton } from '@/components/ui/input-group';

import type { VoiceResult } from '../shared/voice-settings.ts';
import { rpc } from './rpc.ts';
import { openVoiceAudio } from './voice-audio.ts';
import { voiceModelQuery, voiceSettingsQuery } from './voice-settings.tsx';

interface Capture {
  controller: AbortController;
  token?: string;
  closeAudio?: () => void;
  queue: Promise<void>;
  queued: number;
}

type VoicePhase = 'idle' | 'starting' | 'listening' | 'stopping';

function cancel(capture: Capture | undefined) {
  capture?.controller.abort();

  if (capture?.token) {
    void rpc.voice
      .cancel({ token: capture.token })
      .catch(error => console.warn('结束收音失败', error));
  }
}

function captureError(error: unknown) {
  if (error instanceof ORPCError) {
    return error.message;
  }

  if (error instanceof DOMException) {
    if (['NotFoundError', 'OverconstrainedError'].includes(error.name)) {
      return '麦克风不可用，请在语音设置中重新选择输入音源。';
    }

    if (error.name === 'NotAllowedError') {
      return '无法访问麦克风，请检查系统的麦克风权限。';
    }
  }

  console.warn('收音失败', error);

  return '无法收音，请检查麦克风后重试。';
}

function useVoiceCapture(workspaceId: string, id: string, deviceId = 'default') {
  const active = useRef<Capture>(undefined);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [status, setStatus] = useState<VoiceResult>();
  const [sentence, setSentence] = useState('');
  const [error, setError] = useState('');

  useEffect(
    () => () => {
      const capture = active.current;
      active.current = undefined;
      cancel(capture);
    },
    [],
  );

  function publish(result: VoiceResult) {
    setStatus(previous =>
      previous?.speaking === result.speaking && previous.preview === result.preview
        ? previous
        : result,
    );

    if (result.sentences.length) {
      setSentence(result.sentences.join(' '));
    }
  }

  function fail(capture: Capture, message: string) {
    if (active.current === capture) {
      active.current = undefined;
      cancel(capture);
      setStatus(undefined);
      setPhase('idle');
      setError(message);
    }
  }

  function push(capture: Capture, token: string, pcm: string) {
    if (capture.queued >= 32) {
      fail(capture, '语音识别跟不上收音速度，请重新开始收音。');

      return;
    }

    capture.queued++;
    capture.queue = capture.queue
      .then(async () => {
        if (active.current === capture) {
          const result = await rpc.voice.audio(
            { token, pcm },
            { signal: capture.controller.signal },
          );

          if (active.current === capture) {
            publish(result);
          }
        }
      })
      .catch((error_: unknown) => fail(capture, captureError(error_)))
      .finally(() => {
        capture.queued--;
      });
  }

  async function start() {
    if (active.current) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const capture: Capture = { controller, queue: Promise.resolve(), queued: 0 };
    active.current = capture;
    setPhase('starting');
    setError('');
    setSentence('');

    try {
      const audio = await openVoiceAudio(deviceId, signal);
      capture.closeAudio = audio.close;
      const token = await rpc.voice.start({ workspaceId, id }, { signal });
      capture.token = token;
      signal.throwIfAborted();
      await audio.listen(
        pcm => push(capture, token, pcm),
        () => fail(capture, '麦克风已断开，请检查输入音源。'),
      );
      signal.throwIfAborted();
      setPhase('listening');
    } catch (error_) {
      if (!signal.aborted) {
        fail(capture, captureError(error_));
      }
    }
  }

  async function stop() {
    const capture = active.current;

    if (!capture?.token) {
      return;
    }

    capture.closeAudio?.();
    setPhase('stopping');
    await capture.queue;

    if (active.current !== capture) {
      return;
    }

    try {
      const result = await rpc.voice.stop(
        { token: capture.token },
        { signal: capture.controller.signal },
      );

      if (active.current === capture) {
        publish(result);
        active.current = undefined;
        capture.controller.abort();
        setPhase('idle');
      }
    } catch (error_) {
      fail(capture, captureError(error_));
    }
  }

  return { error, status, sentence, phase, start, stop, dismiss: () => setSentence('') };
}

function VoiceCaption({ voice }: { voice: ReturnType<typeof useVoiceCapture> }) {
  const caption = voice.status?.speaking ? voice.status.preview || '正在识别…' : voice.sentence;
  const text = voice.error || caption;

  if (!text) {
    return null;
  }

  return (
    <div className="bg-popover text-popover-foreground border-border pointer-events-auto absolute inset-x-0 bottom-[calc(100%+0.5rem)] z-10 flex min-w-0 items-start gap-2 rounded-xl border px-3 py-2 text-sm shadow-sm">
      <Mic className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 wrap-break-word" role={voice.error ? 'alert' : 'status'}>
        {text}
      </p>
      {voice.phase === 'idle' && !voice.error && (
        <InputGroupButton
          type="button"
          size="icon-xs"
          aria-label="关闭语音字幕"
          onClick={voice.dismiss}
        >
          <X aria-hidden="true" />
        </InputGroupButton>
      )}
    </div>
  );
}

export function VoiceCaptureControl({
  enabled,
  ...target
}: {
  enabled: boolean;
  workspaceId: string;
  id: string;
}) {
  return enabled ? <ActiveVoiceControl {...target} /> : null;
}

function ActiveVoiceControl({ workspaceId, id }: { workspaceId: string; id: string }) {
  const model = useQuery(voiceModelQuery);
  const settings = useQuery(voiceSettingsQuery);
  const voice = useVoiceCapture(workspaceId, id, settings.data?.deviceId);
  const available = model.data?.state === 'ready';
  const listening = voice.phase === 'listening';
  const label = listening ? '停止收音' : '开始收音';
  const Icon = listening ? MicOff : Mic;
  const canToggle = listening || (voice.phase === 'idle' && available && Boolean(settings.data));
  const needsModel = model.isSuccess && !available;

  return (
    <>
      <VoiceCaption voice={voice} />
      <InputGroupButton
        type="button"
        variant={listening ? 'default' : 'outline'}
        size="icon-xs"
        className="rounded-full"
        aria-label={label}
        title={label}
        aria-pressed={listening}
        disabled={!canToggle}
        onClick={() => {
          void (listening ? voice.stop() : voice.start());
        }}
      >
        <Icon aria-hidden="true" />
      </InputGroupButton>
      {needsModel && (
        <Link
          to="/settings"
          search={{ section: 'voice' }}
          className="text-muted-foreground px-1 text-xs underline-offset-2 hover:underline"
        >
          下载语音模型
        </Link>
      )}
    </>
  );
}
