type VoiceIntent = 'on' | 'off';

const voiceIntentKey = (workspaceId: string) => `herald-voice-intent:${workspaceId}`;

export function readVoiceIntent(storage: Pick<Storage, 'getItem'>, workspaceId: string) {
  const saved = storage.getItem(voiceIntentKey(workspaceId));

  return saved === 'on' || saved === 'off' ? saved : undefined;
}

export function saveVoiceIntent(
  storage: Pick<Storage, 'setItem'>,
  workspaceId: string,
  intent: VoiceIntent,
) {
  storage.setItem(voiceIntentKey(workspaceId), intent);
}
