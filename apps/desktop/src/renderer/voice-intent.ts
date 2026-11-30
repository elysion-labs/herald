export type VoiceIntent = 'on' | 'off';

interface VoiceVisit {
  visible: boolean;
  liveStartedAt: number | null;
  ending: boolean;
}

export function shouldResumeVoice(
  intent: VoiceIntent | undefined,
  previous: VoiceVisit | undefined,
  current: VoiceVisit,
) {
  if (intent === 'off' || current.ending) {
    return false;
  }

  if (current.liveStartedAt !== null && current.liveStartedAt !== previous?.liveStartedAt) {
    return true;
  }

  const entered = !previous || (current.visible && !previous.visible);

  return entered && (intent === 'on' || current.liveStartedAt !== null);
}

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
