import type { AgentRunEnd } from '@herald/agent';
import type { ReminderTrigger } from '@herald/live-assistant/settings';

import type { NotificationSettings } from '../shared/notification-settings.ts';

// 答谢（礼物、醒目留言、上舰）、观众招呼和话题衔接都适合主播当场处理。
const liveReminderSoundKinds: ReadonlySet<ReminderTrigger['kind']> = new Set([
  'gift',
  'welcome',
  'entry',
  'silence',
  'liveStart',
]);

export function shouldPlayNotificationSound(
  mode: NotificationSettings['sound'],
  event: AgentRunEnd,
) {
  return (
    mode === 'all' ||
    (mode === 'live' &&
      event.type === 'reminder' &&
      event.delivered &&
      liveReminderSoundKinds.has(event.kind))
  );
}

const quietPeriodMs = 1500;

export function debounceNotificationSound(play: () => void, now = () => performance.now()) {
  let lastPlayedAt = -Infinity;

  return () => {
    const time = now();

    if (time - lastPlayedAt < quietPeriodMs) {
      return;
    }

    lastPlayedAt = time;
    play();
  };
}

let audio: AudioContext | undefined;

async function playChime() {
  audio ??= new AudioContext();
  const context = audio;

  if (context.state !== 'running') {
    await context.resume();
  }

  const now = context.currentTime;

  for (const [index, frequency] of [523.25, 659.25].entries()) {
    const start = now + index * 0.08;
    const end = start + 0.17;
    const tone = context.createOscillator();
    const gain = context.createGain();

    tone.type = 'sine';
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.075, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    tone.connect(gain);
    gain.connect(context.destination);

    tone.onended = () => {
      tone.disconnect();
      gain.disconnect();
    };

    tone.start(start);
    tone.stop(end);
  }
}

export const playNotificationSound = debounceNotificationSound(() => {
  void playChime().catch((error: unknown) => console.warn('无法播放提示音', error));
});
