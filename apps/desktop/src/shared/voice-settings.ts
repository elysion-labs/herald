import { z } from 'zod';

export const voiceSettings = z.object({
  deviceId: z.string().max(512),
});

export type VoiceSettings = z.infer<typeof voiceSettings>;

export const defaultVoiceSettings: VoiceSettings = { deviceId: 'default' };
