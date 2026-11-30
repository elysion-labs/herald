import { ORPCError } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Mic, MicOff, X } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

import { InputGroupButton } from '@/components/ui/input-group';

import type { VoiceResult } from '../shared/voice-settings.ts';
import { rpc } from './rpc.ts';
import { openVoiceAudio } from './voice-audio.ts';
import { readVoiceIntent, saveVoiceIntent, shouldResumeVoice, wentLive } from './voice-intent.ts';
import type { VoiceIntent } from './voice-intent.ts';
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

function useVoiceCapture(workspaceId: string, id: string | undefined, deviceId = 'default') {
  const active = useRef<Capture>(undefined);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [status, setStatus] = useState<VoiceResult>();
  const [sentence, setSentence] = useState('');
  const [error, setError] = useState('');
  const [usingDefault, setUsingDefault] = useState(false);

  useLayoutEffect(() => {
    setPhase('idle');
    setStatus(undefined);
    setSentence('');
    setError('');
    setUsingDefault(false);

    return () => {
      const capture = active.current;
      active.current = undefined;
      cancel(capture);
    };
  }, [workspaceId, id]);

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
      .catch((error_: unknown) => {
        if (!capture.controller.signal.aborted) {
          fail(capture, captureError(error_));
        }
      })
      .finally(() => {
        capture.queued--;
      });
  }

  async function start() {
    if (!id || active.current) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const capture: Capture = { controller, queue: Promise.resolve(), queued: 0 };
    active.current = capture;
    setPhase('starting');
    setError('');
    setSentence('');
    setUsingDefault(false);

    try {
      const audio = await openVoiceAudio(deviceId, signal);
      capture.closeAudio = audio.close;
      const token = await rpc.voice.start({ workspaceId, id }, { signal });
      capture.token = token;

      if (signal.aborted) {
        cancel(capture);

        return;
      }

      await audio.listen(
        pcm => push(capture, token, pcm),
        () => fail(capture, '麦克风已断开，请检查输入音源。'),
      );
      signal.throwIfAborted();
      setUsingDefault(audio.usingDefault);
      setPhase('listening');
    } catch (error_) {
      if (!signal.aborted) {
        fail(capture, captureError(error_));
      }
    }
  }

  async function stop() {
    const capture = active.current;
    setError('');
    setUsingDefault(false);

    if (!capture?.token || phase === 'starting') {
      active.current = undefined;
      cancel(capture);
      setPhase('idle');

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

  return {
    error,
    usingDefault,
    status,
    sentence,
    phase,
    start,
    stop,
    dismiss: () => setSentence(''),
  };
}

type VoiceCapture = ReturnType<typeof useVoiceCapture>;

function voiceButton(
  voice: VoiceCapture,
  intent: VoiceIntent | undefined,
  canStart: boolean,
  needsModel: boolean,
  problem: string,
) {
  const warning = problem || (voice.usingDefault ? '所选麦克风不可用，正在使用默认麦克风。' : '');

  if (voice.phase === 'starting' || voice.phase === 'listening') {
    return { label: '停止收音', canToggle: true, active: true, willStop: true, warning };
  }

  const willStop = intent !== 'off' && Boolean(problem || (intent === 'on' && needsModel));

  return {
    label: willStop ? '关闭自动收音' : '开始收音',
    canToggle: voice.phase === 'idle' && (willStop || canStart),
    active: false,
    willStop,
    warning,
  };
}

const VoiceCaptureContext = createContext<{
  voice: VoiceCapture;
  button: ReturnType<typeof voiceButton>;
  canToggle: boolean;
  needsModel: boolean;
  toggle: () => void;
} | null>(null);

export function VoiceCaptureProvider({
  workspaceId,
  id,
  liveStartedAt,
  visible,
  ending,
  children,
}: {
  workspaceId: string;
  id?: string;
  liveStartedAt: number | null;
  visible: boolean;
  ending: boolean;
  children: ReactNode;
}) {
  const model = useQuery(voiceModelQuery);
  const settings = useQuery(voiceSettingsQuery);
  const target = ending ? undefined : id;
  const voice = useVoiceCapture(workspaceId, target, settings.data?.deviceId);
  const [intent, setIntent] = useState(() => readVoiceIntent(localStorage, workspaceId));
  const previous = useRef<Parameters<typeof shouldResumeVoice>[1]>(undefined);
  const pendingResume = useRef(false);
  const forceResume = useRef(false);
  const available = model.data?.state === 'ready';
  const canStart = Boolean(target && available && settings.data);
  const readyToDecide = !model.isPending && !settings.isPending;
  const needsModel = model.isSuccess && !available;
  const queryProblem = model.error || settings.error ? '无法读取语音模型或麦克风设置。' : '';
  const button = voiceButton(voice, intent, canStart, needsModel, voice.error || queryProblem);
  const canToggle = Boolean(target) && button.canToggle;

  const resume = useEffectEvent((force: boolean) => {
    if (canStart && (force || intent !== 'off') && voice.phase === 'idle') {
      void voice.start();
    }
  });

  useEffect(() => {
    const current = { visible, liveStartedAt, ending };

    if (!target) {
      pendingResume.current = false;
    } else if (wentLive(previous.current, current)) {
      // 开播默认开始转写：上一场的手动停止不带到新的一场。
      saveVoiceIntent(localStorage, workspaceId, 'on');
      setIntent('on');
      pendingResume.current = true;
      forceResume.current = true;
    } else if (shouldResumeVoice(intent, previous.current, current)) {
      pendingResume.current = true;
    }

    if (id) {
      previous.current = current;
    }

    if (pendingResume.current && readyToDecide) {
      pendingResume.current = false;
      resume(forceResume.current);
      forceResume.current = false;
    }
  }, [id, workspaceId, target, liveStartedAt, visible, ending, readyToDecide, intent]);

  function toggle() {
    if (!canToggle) {
      return;
    }

    const next = button.willStop ? 'off' : 'on';
    saveVoiceIntent(localStorage, workspaceId, next);
    setIntent(next);
    void (next === 'off' ? voice.stop() : voice.start());
  }

  return (
    <VoiceCaptureContext value={{ voice, button, canToggle, needsModel, toggle }}>
      {children}
    </VoiceCaptureContext>
  );
}

function VoiceCaption({ voice }: { voice: ReturnType<typeof useVoiceCapture> }) {
  const caption = voice.status?.speaking ? voice.status.preview || '正在识别…' : voice.sentence;

  if (!caption) {
    return null;
  }

  return (
    <div
      data-voice-caption
      className="bg-popover text-popover-foreground border-border pointer-events-auto absolute inset-x-0 bottom-[calc(100%+0.5rem)] z-10 flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-sm shadow-sm"
    >
      <Mic className="size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 wrap-break-word" role="status">
        {caption}
      </p>
      {voice.phase === 'idle' && (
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

export function VoiceCaptureControl({ enabled }: { enabled: boolean }) {
  const capture = useContext(VoiceCaptureContext);

  if (!enabled || !capture) {
    return null;
  }

  const { voice, button, canToggle, needsModel, toggle } = capture;
  const { active, label, warning, willStop } = button;
  const Icon = willStop ? MicOff : Mic;

  return (
    <>
      <VoiceCaption voice={voice} />
      <InputGroupButton
        type="button"
        variant={active ? 'default' : 'outline'}
        size="icon-xs"
        className="rounded-full"
        aria-label={label}
        title={warning || label}
        aria-pressed={active}
        disabled={!canToggle}
        onClick={toggle}
      >
        <Icon aria-hidden="true" />
      </InputGroupButton>
      {warning && <span className="text-muted-foreground px-1 text-xs">{warning}</span>}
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
