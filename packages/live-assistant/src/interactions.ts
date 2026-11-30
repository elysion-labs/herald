import type { LiveActivity, LivePlatform, LiveViewer } from '@herald/live';

import type { AssistantSettings, GiftItem } from './settings.ts';

export type GiftActivity = Extract<LiveActivity, { kind: 'gift' | 'superChat' | 'guard' }>;

const highGiftValue = 100;

const guardNames: Record<number, string> = { 1: '总督', 2: '提督', 3: '舰长' };

/** 观众身份的一行描述，例如「舰长 · 粉丝牌 鲨鱼 21 级」。 */
export function identityOf(viewer: LiveViewer, platform: LivePlatform) {
  const levelName = platform === 'bilibili' ? '荣耀等级' : '财富等级';

  const parts = [
    viewer.guardLevel ? guardNames[viewer.guardLevel] : undefined,
    viewer.badge ? `粉丝牌 ${viewer.badge.name} ${viewer.badge.level} 级` : undefined,
    viewer.payLevel ? `${levelName} ${viewer.payLevel} 级` : undefined,
  ].filter(Boolean);

  return parts.length ? parts.join(' · ') : '普通观众';
}

export function isEligibleGift(
  activity: LiveActivity,
  gifts: AssistantSettings['gifts'],
): activity is GiftActivity {
  if (!gifts.enabled) {
    return false;
  }

  if (activity.kind === 'gift') {
    return (activity.value ?? 0) >= gifts.minValue;
  }

  if (activity.kind === 'superChat') {
    return gifts.superChat;
  }

  return activity.kind === 'guard' && gifts.guard;
}

export function isPriorityGift(activity: GiftActivity) {
  return activity.kind !== 'gift' || (activity.value ?? 0) >= highGiftValue;
}

/** 同一观众的同种礼物合并数量和已知金额。 */
export function mergeGiftActivity(previous: GiftActivity | undefined, activity: GiftActivity) {
  if (previous?.kind !== 'gift' || activity.kind !== 'gift') {
    return activity;
  }

  const value = (previous.value ?? 0) + (activity.value ?? 0);

  return {
    ...activity,
    count: previous.count + activity.count,
    value:
      previous.value === null && activity.value === null ? null : Math.round(value * 100) / 100,
  };
}

export function giftItem(activity: GiftActivity): GiftItem {
  const { platform, viewer, value } = activity;
  let item: string;

  switch (activity.kind) {
    case 'gift': {
      item = `送出 ${activity.giftName} ×${activity.count}`;
      break;
    }

    case 'superChat': {
      item = `醒目留言：「${activity.text}」`;
      break;
    }

    case 'guard': {
      item = `开通${activity.guardName}`;
      break;
    }
  }

  return {
    platform,
    viewerId: viewer.id,
    viewerName: viewer.name,
    item,
    value,
  };
}

/** 取观众满足的最高优先级条件，等级类条件再按等级排序。 */
export function entryPriority(
  viewer: LiveViewer,
  hasMemory: boolean,
  entry: AssistantSettings['entry'],
): readonly [tier: number, level: number] | undefined {
  if (entry.withMemory && hasMemory) {
    return [4, 0];
  }

  if (entry.guard && viewer.guardLevel) {
    return [3, 0];
  }

  const payLevel = viewer.payLevel ?? 0;

  if (entry.minPayLevel > 0 && payLevel >= entry.minPayLevel) {
    return [2, payLevel];
  }

  const badgeLevel = viewer.badge?.level ?? 0;

  if (entry.minBadgeLevel > 0 && badgeLevel >= entry.minBadgeLevel) {
    return [1, badgeLevel];
  }
}
