import { EventEmitter, on } from 'node:events';

import { adapters, supports } from '@herald/live';
import type { LiveActivity, LivePlatform } from '@herald/live';

import { createHeatState, heatTrigger, recordHeat } from './heat.ts';
import type { HeatState } from './heat.ts';
import {
  entryPriority,
  giftItem,
  identityOf,
  isEligibleGift,
  isPriorityGift,
  mergeGiftActivity,
} from './interactions.ts';
import type { GiftActivity } from './interactions.ts';
import { giftPaceWindows } from './settings.ts';
import type { AssistantSettings, EntryViewer, ReminderTrigger } from './settings.ts';

/** 调度需要的弹幕字段。 */
export interface AssistantMessage {
  platform: LivePlatform;
  authorId: string | null;
  authorName: string | null;
  text: string;
  receivedAt: number;
}

/** 宿主应用提供给调度器的能力；调度器本身不接触会话存储、记忆或直播连接。 */
export interface AssistantHost<Turns> {
  /** 当前正在直播的助手会话 id。 */
  activeConversation: () => string | undefined;
  /** 收音也可以在开播前进行。 */
  voiceConversation?: () => string | undefined;
  platforms: () => readonly LivePlatform[];
  isRunning: (conversationId: string) => boolean;
  /** 让 agent 处理一次提醒；delivered=false 表示模型判断无需提醒。 */
  remind: (
    conversationId: string,
    trigger: ReminderTrigger,
    publish: (turns: Turns) => void,
  ) => Promise<{ delivered: boolean }>;
  settings: () => AssistantSettings;
  /** 该观众在此平台已有的记忆内容。 */
  viewerFacts: (platform: LivePlatform, viewerId: string) => string[];
  roomConnected: () => boolean;
  onMessage: (listener: (message: AssistantMessage) => void) => () => void;
  /** 礼物、醒目留言、上舰、进场等互动。 */
  onActivity: (listener: (activity: LiveActivity) => void) => () => void;
  /** 该观众在本场开播之前是否发过弹幕。 */
  viewerSeenBefore: (platform: LivePlatform, viewerId: string) => boolean;
}

export type AssistantEvent<Turns> =
  | { conversationId: string; phase: 'start'; trigger: ReminderTrigger }
  | { conversationId: string; phase: 'update'; turns: Turns }
  | { conversationId: string; phase: 'done'; delivered: boolean; error?: undefined }
  | {
      conversationId: string;
      phase: 'done';
      delivered: false;
      trigger: ReminderTrigger;
      error: string;
      errorCode?: string;
    };

interface QueuedEntry {
  key: string;
  viewer: EntryViewer;
  priority: NonNullable<ReturnType<typeof entryPriority>>;
  queuedAt: number;
}

interface GiftBatch {
  items: Map<string | symbol, GiftActivity>;
  eventKeys: Set<string>;
  dueAt: number;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkspaceState {
  /** 助手会话运行中时暂存的最新一条提醒，空闲后再发。 */
  pending?: ReminderTrigger;
  gifts?: GiftBatch;
  /** 冷场计时的起点：最近一条弹幕或打开会话的时刻。 */
  quietSince: number;
  silenceFired: boolean;
  lastTriggerAt: number;
  lastPeriodicAt: number;
  sincePeriodic: number;
  viewerCooldown: Map<string, number>;
  entryQueue: QueuedEntry[];
  /** 本场已提交进场分析的观众。 */
  entered: Set<string>;
  /** 本场已发过言的观众。 */
  spoken: Set<string>;
  heat: HeatState;
}

const tickInterval = 5000;
const priorityGiftWindow = 2000;
/** 主播最后一次输入后这么久内，非紧急提醒先暂存。 */
const typingHold = 8000;
const entryQueueLimit = 5;
const entryMaxAge = 2 * 60_000;

/**
 * 弹幕自动提醒的调度：规则触发（冷场、有记忆的观众、关注词）与定时批量分析。
 * 只发给当前工作区的助手会话。进场和答谢独立合并，其他提醒暂存最新一条。
 */
export function createLiveAssistant<Turns>(host: AssistantHost<Turns>) {
  const events = new EventEmitter<{ event: [AssistantEvent<Turns>] }>();
  events.setMaxListeners(0);

  const lifetime = new AbortController();
  let activeId: string | undefined;
  let state: WorkspaceState;
  let typingAt: { id: string; time: number } | undefined;
  let speakingId: string | undefined;
  let queuedVoice: string | undefined;

  function syncSession() {
    const id = host.activeConversation();

    if (id !== activeId || !state) {
      clearTimeout(state?.gifts?.timer);
      const now = Date.now();
      activeId = id;
      state = {
        quietSince: now,
        silenceFired: false,
        lastTriggerAt: 0,
        lastPeriodicAt: now,
        sincePeriodic: 0,
        viewerCooldown: new Map(),
        entryQueue: [],
        entered: new Set(),
        spoken: new Set(),
        heat: createHeatState(),
      };
    }

    return id;
  }

  const keyboardTyping = (conversationId: string) =>
    typingAt?.id === conversationId && Date.now() - typingAt.time < typingHold;

  const typing = (conversationId: string) =>
    speakingId === conversationId || keyboardTyping(conversationId);

  function flushVoice() {
    if (!queuedVoice) {
      return false;
    }

    const id = queuedVoice;

    if (id !== host.voiceConversation?.() || !host.settings().voice.autoThink) {
      queuedVoice = undefined;

      return false;
    }

    if (host.isRunning(id) || typing(id)) {
      return false;
    }

    queuedVoice = undefined;
    void deliver(id, { kind: 'voice' });

    return true;
  }

  const isCooling = (now: number, cooldownSeconds: number) =>
    now - state.lastTriggerAt < cooldownSeconds * 1000;

  function fire(trigger: ReminderTrigger) {
    const conversationId = syncSession();
    const now = Date.now();
    const { cooldownSeconds } = host.settings();

    if (!conversationId || isCooling(now, cooldownSeconds)) {
      return false;
    }

    // 会话正在回复或主播正在输入时只保留最新一条，之后补发；冷场提醒过时就没有意义，直接丢弃。
    if (host.isRunning(conversationId) || typing(conversationId)) {
      if (trigger.kind !== 'silence') {
        state.pending = trigger;
      }

      return false;
    }

    state.pending = undefined;
    startReminder(conversationId, trigger, now);

    return true;
  }

  function startReminder(conversationId: string, trigger: ReminderTrigger, now: number) {
    state.lastTriggerAt = now;

    // 熟客提醒真正开始处理时才进入观众冷却，被全局冷却拦下或被新提醒替换都不计。
    if (trigger.kind === 'viewer') {
      state.viewerCooldown.set(`${trigger.platform}:${trigger.viewerId}`, now);
    }

    void deliver(conversationId, trigger);
  }

  /** 交给 agent 处理一次提醒，并把开始、过程与结果广播给界面。 */
  async function deliver(conversationId: string, trigger: ReminderTrigger) {
    events.emit('event', { conversationId, phase: 'start', trigger });

    try {
      const { delivered } = await host.remind(conversationId, trigger, turns =>
        events.emit('event', { conversationId, phase: 'update', turns }),
      );

      events.emit('event', { conversationId, phase: 'done', delivered });
    } catch (error) {
      events.emit('event', {
        conversationId,
        phase: 'done',
        delivered: false,
        trigger,
        error: error instanceof Error ? error.message : '提醒失败',
        errorCode:
          error instanceof Error && 'code' in error && typeof error.code === 'string'
            ? error.code
            : undefined,
      });
    }
  }

  function viewerTrigger(
    message: AssistantMessage,
    state: WorkspaceState,
  ): ReminderTrigger | undefined {
    const viewerId = message.authorId;
    const key = `${message.platform}:${viewerId}`;
    const last = state.viewerCooldown.get(key);

    const cooldown = host.settings().memoryViewers.cooldownMinutes * 60_000;

    if (!viewerId || (last && Date.now() - last < cooldown)) {
      return undefined;
    }

    const facts = host.viewerFacts(message.platform, viewerId).slice(0, 8);

    if (!facts.length) {
      return undefined;
    }

    return {
      kind: 'viewer',
      platform: message.platform,
      viewerId,
      viewerName: message.authorName,
      text: message.text,
      facts,
    };
  }

  function onMessage(message: AssistantMessage) {
    if (!syncSession() || !adapters[message.platform].capabilities.danmaku) {
      return;
    }

    state.quietSince = message.receivedAt;
    state.silenceFired = false;
    state.sincePeriodic += 1;
    recordHeat(state.heat, message.receivedAt);

    const config = host.settings();
    const welcome = welcomeTrigger(message, state, config);

    if (welcome && fire(welcome)) {
      return;
    }

    const viewer = config.memoryViewers.enabled ? viewerTrigger(message, state) : undefined;

    if (viewer && fire(viewer)) {
      return;
    }

    const keyword = config.keywords.enabled
      ? config.keywords.words.find(word => message.text.includes(word))
      : undefined;

    if (keyword) {
      fire({
        kind: 'keyword',
        platform: message.platform,
        keyword,
        viewerName: message.authorName,
        text: message.text,
      });
    }
  }

  type Config = AssistantSettings;

  /** 新观众本场第一次发言，且之前没有弹幕和记忆时，给出欢迎话术。 */
  function welcomeTrigger(
    message: AssistantMessage,
    state: WorkspaceState,
    config: Config,
  ): ReminderTrigger | undefined {
    const viewerId = message.authorId;

    const key = `${message.platform}:${viewerId}`;

    if (!viewerId || state.spoken.has(key)) {
      return undefined;
    }

    state.spoken.add(key);

    const fresh =
      config.welcome.enabled &&
      adapters[message.platform].capabilities.welcome &&
      !host.viewerFacts(message.platform, viewerId).length &&
      !host.viewerSeenBefore(message.platform, viewerId);

    return fresh
      ? {
          kind: 'welcome',
          platform: message.platform,
          viewerId,
          viewerName: message.authorName,
          text: message.text,
        }
      : undefined;
  }

  function pruneEntries(now: number) {
    state.entryQueue = state.entryQueue.filter(entry => now - entry.queuedAt < entryMaxAge);
  }

  /** 符合条件后才入队，同一观众本场只提交一次分析。 */
  function onEntry(activity: LiveActivity, settings: Config['entry']) {
    const { platform, viewer: sourceViewer } = activity;
    const viewerId = sourceViewer.id;
    const key = `${platform}:${viewerId}`;

    if (!viewerId || !settings.enabled || state.entered.has(key)) {
      return;
    }

    const now = Date.now();
    pruneEntries(now);

    if (state.entryQueue.some(entry => entry.key === key)) {
      return;
    }

    const facts = host.viewerFacts(platform, viewerId).slice(0, 8);
    const { capabilities } = adapters[platform];

    const viewer = {
      ...sourceViewer,
      guardLevel: capabilities.guard ? sourceViewer.guardLevel : null,
      badge: capabilities.badgeLevel ? sourceViewer.badge : null,
      payLevel: capabilities.payLevel ? sourceViewer.payLevel : null,
    };

    const priority = entryPriority(viewer, facts.length > 0, settings);

    if (!priority) {
      return;
    }

    state.entryQueue.push({
      key,
      viewer: {
        platform,
        viewerId,
        viewerName: viewer.name,
        identity: identityOf(viewer, platform),
        facts,
      },
      priority,
      queuedAt: now,
    });
    // 稳定排序让同优先级的观众保持入队顺序。
    state.entryQueue.sort((a, b) => b.priority[0] - a.priority[0] || b.priority[1] - a.priority[1]);

    if (state.entryQueue.length > entryQueueLimit) {
      state.entryQueue.pop();
    }
  }

  function checkEntries(conversationId: string, config: Config, now: number) {
    if (!config.entry.enabled) {
      state.entryQueue = [];

      return;
    }

    pruneEntries(now);

    if (
      !state.entryQueue.length ||
      isCooling(now, config.cooldownSeconds) ||
      host.isRunning(conversationId) ||
      typing(conversationId)
    ) {
      return;
    }

    const entries = state.entryQueue;
    state.entryQueue = [];

    for (const { key } of entries) {
      state.entered.add(key);
    }

    const viewers = entries.map(entry => entry.viewer);
    startReminder(conversationId, { kind: 'entry', viewers }, now);
  }

  function checkActiveGifts() {
    const conversationId = syncSession();

    if (conversationId) {
      checkGifts(conversationId, Date.now());
    }
  }

  function queueGift(activity: GiftActivity) {
    const now = Date.now();
    const giftWindow = giftPaceWindows[host.settings().gifts.pace];
    state.gifts ??= {
      items: new Map(),
      eventKeys: new Set(),
      dueAt: now + giftWindow,
      timer: setTimeout(checkActiveGifts, giftWindow),
    };

    const batch = state.gifts;
    const scope = [activity.platform, activity.roomId];

    if (activity.key) {
      const key = JSON.stringify([...scope, activity.kind, activity.key]);

      if (batch.eventKeys.has(key)) {
        return;
      }

      batch.eventKeys.add(key);
    }

    // 缺少 UID 时保留独立条目，避免把同名观众的礼物算给同一个人。
    const key =
      activity.kind === 'gift' && activity.viewer.id
        ? JSON.stringify([...scope, activity.viewer.id, activity.giftName])
        : Symbol();

    const item = mergeGiftActivity(batch.items.get(key), activity);
    batch.items.set(key, item);

    // 高价值互动只会提前当前批次的截止时间，后续事件不会拉长窗口。
    if (isPriorityGift(item) && now + priorityGiftWindow < batch.dueAt) {
      clearTimeout(batch.timer);
      batch.dueAt = now + priorityGiftWindow;
      batch.timer = setTimeout(checkActiveGifts, priorityGiftWindow);
    }
  }

  function takeGifts(): ReminderTrigger | undefined {
    const batch = state?.gifts;

    if (!batch) {
      return;
    }

    clearTimeout(batch.timer);
    state.gifts = undefined;

    const settings = host.settings().gifts;

    const items = [...batch.items.values()]
      .filter(item => isEligibleGift(item, settings))
      .sort((a, b) => Number(isPriorityGift(b)) - Number(isPriorityGift(a)))
      .map(giftItem);

    return items.length ? { kind: 'gift', items } : undefined;
  }

  function checkGifts(conversationId: string, now: number) {
    if (!state.gifts || now < state.gifts.dueAt || host.isRunning(conversationId)) {
      return false;
    }

    const trigger = takeGifts();

    if (!trigger) {
      return false;
    }

    startReminder(conversationId, trigger, now);

    return true;
  }

  /** 互动事件只在已开播的场次里处理。 */
  function onActivity(activity: LiveActivity) {
    const { kind, platform } = activity;

    if (kind === 'follow' || !adapters[platform].capabilities[kind]) {
      return;
    }

    if (!syncSession()) {
      return;
    }

    const config = host.settings();

    if (kind === 'entry') {
      onEntry(activity, config.entry);

      return;
    }

    if (isEligibleGift(activity, config.gifts)) {
      queueGift(activity);
    }
  }

  /** 冷场提醒：只在确认直播中时计时；刚开播时从开播时刻重新计时。 */
  function checkSilence(config: Config, now: number) {
    const quiet = now - state.quietSince;

    if (config.silence.enabled && !state.silenceFired && quiet >= config.silence.seconds * 1000) {
      state.silenceFired = fire({ kind: 'silence', seconds: Math.round(quiet / 1000) });
    }
  }

  function checkHeat(config: Config, now: number) {
    const trigger = heatTrigger(state.heat, config.heat, now);

    if (trigger) {
      fire(trigger);
    }
  }

  function checkPeriodic(config: Config, now: number) {
    if (!config.periodic.enabled || now - state.lastPeriodicAt < config.periodic.minutes * 60_000) {
      return;
    }

    const count = state.sincePeriodic;
    state.lastPeriodicAt = now;
    state.sincePeriodic = 0;

    if (count >= config.periodic.minMessages) {
      fire({ kind: 'periodic', minutes: config.periodic.minutes, count });
    }
  }

  function pendingRuleEnabled(trigger: ReminderTrigger, config: Config) {
    if (trigger.kind === 'keyword') {
      return config.keywords.enabled && config.keywords.words.includes(trigger.keyword);
    }

    if (trigger.kind === 'voice') {
      return config.voice.autoThink;
    }

    const rule = trigger.kind === 'viewer' ? 'memoryViewers' : trigger.kind;

    return config[rule === 'gift' ? 'gifts' : rule].enabled;
  }

  function tick() {
    if (flushVoice()) {
      return;
    }

    const conversationId = syncSession();
    const now = Date.now();

    if (!conversationId || checkGifts(conversationId, now) || !host.roomConnected()) {
      return;
    }

    const config = host.settings();

    if (state.pending && !pendingRuleEnabled(state.pending, config)) {
      state.pending = undefined;
    }

    if (state.pending && !host.isRunning(conversationId) && !typing(conversationId)) {
      if (fire(state.pending)) {
        return;
      }
    }

    if (supports(host.platforms(), 'danmaku')) {
      checkSilence(config, now);
      checkPeriodic(config, now);
      checkHeat(config, now);
    }

    checkEntries(conversationId, config, now);
  }

  const unsubscribe = host.onMessage(onMessage);
  const unsubscribeActivity = host.onActivity(onActivity);
  const timer = setInterval(tick, tickInterval);

  /** 开播推荐和下播前的提醒等待会话空闲，最多等两分钟。 */
  async function run(conversationId: string, trigger: ReminderTrigger) {
    const deadline = Date.now() + 2 * 60_000;

    while (!lifetime.signal.aborted && host.isRunning(conversationId) && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 1000);
      });
    }

    if (!lifetime.signal.aborted) {
      await deliver(conversationId, trigger);
    }
  }

  return {
    run,
    /** 下播关闭事件入口后，交付本场还没发出的答谢。 */
    async flushGifts(conversationId: string) {
      const trigger = conversationId === activeId ? takeGifts() : undefined;

      if (trigger) {
        await run(conversationId, trigger);
      }
    },
    /** 主播正在助手会话里输入。 */
    typing(conversationId: string) {
      typingAt = { id: conversationId, time: Date.now() };
    },
    voice(conversationId: string, { speaking, ended }: { speaking: boolean; ended: boolean }) {
      speakingId = speaking ? conversationId : undefined;

      if (ended && host.settings().voice.autoThink) {
        queuedVoice = conversationId;
        flushVoice();
      }
    },
    async *watch(signal?: AbortSignal) {
      const combined = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;

      if (combined.aborted) {
        return;
      }

      const updates = on(events, 'event', { signal: combined });

      try {
        for await (const [event] of updates as AsyncIterableIterator<[AssistantEvent<Turns>]>) {
          yield event;
        }
      } catch (error) {
        if (!combined.aborted) {
          throw error;
        }
      } finally {
        await updates.return?.();
      }
    },
    dispose() {
      lifetime.abort();
      clearInterval(timer);
      clearTimeout(state?.gifts?.timer);
      unsubscribe();
      unsubscribeActivity();
    },
  };
}
