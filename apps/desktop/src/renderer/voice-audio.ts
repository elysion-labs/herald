import { voiceChunkSize, voiceSampleRate } from '../shared/voice-settings.ts';
import workletUrl from './voice-worklet.js?url&no-inline';

function getMicrophone(deviceId: string) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId === 'default' ? {} : { deviceId: { exact: deviceId } }),
      channelCount: 1,
    },
    video: false,
  });
}

export async function openVoiceAudio(deviceId: string, signal: AbortSignal) {
  let usingDefault = false;

  const stream = await getMicrophone(deviceId).catch((error: unknown) => {
    signal.throwIfAborted();

    if (
      deviceId === 'default' ||
      !(error instanceof DOMException) ||
      !['NotFoundError', 'OverconstrainedError'].includes(error.name)
    ) {
      throw error;
    }

    usingDefault = true;

    return getMicrophone('default');
  });

  let context: AudioContext | undefined;

  const close = () => {
    stream.getTracks().forEach(track => track.stop());

    if (context) {
      void context.close().catch(error => console.warn('关闭麦克风音频流失败', error));
      context = undefined;
    }
  };

  try {
    signal.throwIfAborted();
    const audio = new AudioContext({ sampleRate: voiceSampleRate });
    context = audio;
    await audio.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();
    const source = audio.createMediaStreamSource(stream);

    const worklet = new AudioWorkletNode(audio, 'herald-voice', {
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { chunkSize: voiceChunkSize },
    });

    signal.addEventListener('abort', close, { once: true });

    return {
      close,
      usingDefault,
      async listen(onAudio: (pcm: string) => void, onEnded: () => void) {
        for (const track of stream.getAudioTracks()) {
          if (track.readyState === 'ended') {
            throw new DOMException('麦克风已断开', 'NotFoundError');
          }

          track.addEventListener('ended', onEnded, { signal });
        }

        worklet.addEventListener('processorerror', onEnded, { signal });

        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
          const { buffer, byteOffset, byteLength } = event.data;
          const bytes = new Uint8Array(buffer, byteOffset, byteLength);
          onAudio(btoa(String.fromCharCode(...bytes)));
        };

        source.connect(worklet);
        // 输出为全零，连接扬声器让 AudioWorklet 保持运行，避免麦克风回放。
        worklet.connect(audio.destination);
        await audio.resume();
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
