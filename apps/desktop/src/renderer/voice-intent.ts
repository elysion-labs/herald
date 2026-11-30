export type VoiceIntent = 'on' | 'off';

interface VoiceVisit {
  visible: boolean;
  liveStartedAt: number | null;
  ending: boolean;
}

/**
 * 是否自动开始收音：开播时，或在直播中回到助手页、切回工作区、重启应用时恢复；
 * 主播手动停止过（intent 为 off）、正在下播或还没开播时都不自动开始。
 */
export function shouldResumeVoice(
  intent: VoiceIntent | undefined,
  previous: VoiceVisit | undefined,
  current: VoiceVisit,
) {
  // 只在直播中自动收音；没开播时只能手动点麦克风开始。
  if (intent === 'off' || current.ending || current.liveStartedAt === null) {
    return false;
  }

  if (current.liveStartedAt !== previous?.liveStartedAt) {
    return true;
  }

  return !previous || (current.visible && !previous.visible);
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
