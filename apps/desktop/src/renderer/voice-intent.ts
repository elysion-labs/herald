export type VoiceIntent = 'on' | 'off';

interface VoiceVisit {
  visible: boolean;
  liveStartedAt: number | null;
  ending: boolean;
}

/** 这次变化是否是开播：同一页面里从未开播变成新的一场。重启应用时没有上一状态，不算开播。 */
export function wentLive(previous: VoiceVisit | undefined, current: VoiceVisit) {
  return (
    previous !== undefined &&
    !current.ending &&
    current.liveStartedAt !== null &&
    current.liveStartedAt !== previous.liveStartedAt
  );
}

/**
 * 是否自动开始收音。模型已下载时，每次开播都默认开始，不受上一场手动停止的影响；
 * 直播中回到助手页、切回工作区或重启应用时，按本场的手动选择恢复；还没开播时不自动开始。
 */
export function shouldResumeVoice(
  intent: VoiceIntent | undefined,
  previous: VoiceVisit | undefined,
  current: VoiceVisit,
) {
  if (wentLive(previous, current)) {
    return true;
  }

  if (intent === 'off' || current.ending || current.liveStartedAt === null) {
    return false;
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
