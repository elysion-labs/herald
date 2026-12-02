import { createRequire } from 'node:module';
import { join } from 'node:path';

import { voiceFrameSize, voiceSampleRate } from '../shared/voice-settings.ts';
import type { VoiceResult } from '../shared/voice-settings.ts';

interface OfflineStream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
}

interface OfflineRecognizer {
  createStream(): OfflineStream;
  decode(stream: OfflineStream): void;
  getResult(stream: OfflineStream): { text: string };
}

interface Vad {
  acceptWaveform(samples: Float32Array): void;
  isEmpty(): boolean;
  isDetected(): boolean;
  front(enableExternalBuffer: boolean): { samples: Float32Array };
  pop(): void;
  flush(): void;
}

// npm 包提供 CommonJS 接口和 N-API 预编译文件，没有 TypeScript 声明。
const { OfflineRecognizer, Vad } = createRequire(import.meta.url)('sherpa-onnx-node') as {
  OfflineRecognizer: new (config: {
    featConfig: { sampleRate: number; featureDim: number };
    modelConfig: {
      senseVoice: { model: string; language: string; useInverseTextNormalization: number };
      tokens: string;
      numThreads: number;
      provider: string;
    };
  }) => OfflineRecognizer;
  Vad: new (
    config: {
      sileroVad: {
        model: string;
        threshold: number;
        minSpeechDuration: number;
        minSilenceDuration: number;
        maxSpeechDuration: number;
        windowSize: number;
      };
      sampleRate: number;
      numThreads: number;
    },
    bufferSeconds: number,
  ) => Vad;
};

const [recognizerDirectory, vadDirectory, silence] = process.argv.slice(2);
const port = process.parentPort;

const recognizer = new OfflineRecognizer({
  featConfig: { sampleRate: voiceSampleRate, featureDim: 80 },
  modelConfig: {
    senseVoice: {
      model: join(recognizerDirectory, 'model.int8.onnx'),
      language: 'auto',
      useInverseTextNormalization: 1,
    },
    tokens: join(recognizerDirectory, 'tokens.txt'),
    numThreads: 2,
    provider: 'cpu',
  },
});

const vad = new Vad(
  {
    sileroVad: {
      model: join(vadDirectory, 'silero_vad.onnx'),
      threshold: 0.5,
      minSpeechDuration: 0.2,
      minSilenceDuration: Number(silence) / 1000,
      maxSpeechDuration: 25,
      windowSize: voiceFrameSize,
    },
    sampleRate: voiceSampleRate,
    numThreads: 1,
  },
  30,
);

const prerollFrames = Math.ceil((0.4 * voiceSampleRate) / voiceFrameSize);
const previewInterval = Math.ceil((1.2 * voiceSampleRate) / voiceFrameSize);
const frames: Float32Array[] = [];
let preview = '';
let nextPreview = previewInterval;

function recognize(samples: Float32Array) {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: voiceSampleRate });
  recognizer.decode(stream);

  return recognizer.getResult(stream).text.trim();
}

function updatePreview() {
  if (!vad.isDetected() || frames.length < nextPreview) {
    return;
  }

  // SenseVoice 是离线模型。定期重识别当前片段，预览会被断句后的完整结果替换。
  const samples = new Float32Array(frames.length * voiceFrameSize);
  frames.forEach((frame, index) => samples.set(frame, index * voiceFrameSize));
  preview = recognize(samples);
  nextPreview = frames.length + previewInterval;
}

function drainSentences(sentences: string[]) {
  const ended = !vad.isEmpty();

  while (!vad.isEmpty()) {
    const text = recognize(vad.front(false).samples);
    vad.pop();
    frames.length = 0;
    preview = '';
    nextPreview = previewInterval;

    if (text) {
      sentences.push(text);
    }
  }

  return ended;
}

port.on('message', (event: { data: Float32Array | 'stop' }) => {
  const { data } = event;
  const sentences: string[] = [];
  let ended = false;

  if (data === 'stop') {
    vad.flush();
    ended = drainSentences(sentences);
  } else {
    for (let start = 0; start < data.length; start += voiceFrameSize) {
      const frame = data.subarray(start, start + voiceFrameSize);
      vad.acceptWaveform(frame);
      frames.push(frame);

      if (drainSentences(sentences)) {
        ended = true;
      }

      if (!vad.isDetected() && frames.length > prerollFrames) {
        frames.shift();
      }
    }

    updatePreview();
  }

  port.postMessage({
    speaking: data !== 'stop' && vad.isDetected(),
    ended,
    preview: data === 'stop' ? '' : preview,
    sentences,
  } satisfies VoiceResult);
});
port.postMessage('ready');
