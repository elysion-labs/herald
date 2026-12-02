import { z } from 'zod';

const voiceDownloadSource = z.enum(['github', 'mirror']);

export type VoiceDownloadSource = z.infer<typeof voiceDownloadSource>;

export const voiceSettings = z.object({
  deviceId: z.string().max(512),
  silenceMs: z.number().int().min(300).max(2500),
  downloadSource: voiceDownloadSource,
});

export type VoiceSettings = z.infer<typeof voiceSettings>;

export const defaultVoiceSettings: VoiceSettings = {
  deviceId: 'default',
  silenceMs: 800,
  downloadSource: 'github',
};

export const voiceSampleRate = 16_000;

export const voiceFrameSize = 512;

export const voiceChunkSize = voiceFrameSize * 3;

export interface VoiceResult {
  speaking: boolean;
  ended: boolean;
  preview: string;
  sentences: string[];
}
