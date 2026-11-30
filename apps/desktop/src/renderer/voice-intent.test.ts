import { describe, expect, it } from 'vite-plus/test';

import { readVoiceIntent, saveVoiceIntent, shouldResumeVoice } from './voice-intent.ts';

const idle = { visible: true, liveStartedAt: null, ending: false };
const live = { ...idle, liveStartedAt: 100 };

describe('voice intent', () => {
  it('persists explicit choices independently per workspace', () => {
    const values = new Map<string, string>();
    const read = () => ({ getItem: (key: string) => values.get(key) ?? null });
    const storage = { setItem: (key: string, value: string) => values.set(key, value) };

    saveVoiceIntent(storage, 'first', 'on');
    saveVoiceIntent(storage, 'second', 'off');

    expect(readVoiceIntent(read(), 'first')).toBe('on');
    expect(readVoiceIntent(read(), 'second')).toBe('off');
    expect(readVoiceIntent(read(), 'new')).toBeUndefined();
  });

  it('starts on broadcast unless explicitly disabled', () => {
    expect(shouldResumeVoice(undefined, idle, live)).toBe(true);
    expect(shouldResumeVoice('off', idle, live)).toBe(true);
    expect(shouldResumeVoice('off', undefined, live)).toBe(false);
    expect(shouldResumeVoice(undefined, undefined, idle)).toBe(false);
  });

  it('starts on every new broadcast even after a manual stop, but keeps the stop on restart', () => {
    expect(shouldResumeVoice('off', idle, live)).toBe(true);
    expect(shouldResumeVoice('off', undefined, live)).toBe(false);
    expect(shouldResumeVoice('off', live, { ...live, visible: false })).toBe(false);
  });

  it('never starts automatically before going live', () => {
    const hidden = { ...idle, visible: false };

    expect(shouldResumeVoice('on', undefined, idle)).toBe(false);
    expect(shouldResumeVoice('on', hidden, idle)).toBe(false);
    expect(shouldResumeVoice(undefined, hidden, idle)).toBe(false);
  });

  it('restores after reopening or switching to a workspace with a saved choice', () => {
    expect(shouldResumeVoice('on', undefined, { ...live, visible: false })).toBe(true);
    expect(shouldResumeVoice(undefined, undefined, live)).toBe(true);
  });

  it('tries again on returning to the assistant, without retrying within the same visit', () => {
    const hidden = { ...live, visible: false };

    expect(shouldResumeVoice('on', live, live)).toBe(false);
    expect(shouldResumeVoice('on', live, hidden)).toBe(false);
    expect(shouldResumeVoice('on', hidden, live)).toBe(true);
  });

  it('does not restart when ending or when end replaces the assistant on the same page', () => {
    const ending = { ...live, ending: true };

    expect(shouldResumeVoice('on', live, ending)).toBe(false);
    expect(shouldResumeVoice('on', ending, idle)).toBe(false);
    expect(shouldResumeVoice('on', idle, { ...live, liveStartedAt: 200 })).toBe(true);
  });
});
