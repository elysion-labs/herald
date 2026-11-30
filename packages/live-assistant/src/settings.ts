import { z } from 'zod';

const platform = z.enum(['bilibili', 'douyin']);

const enabled = z.boolean();
const silenceSeconds = z.number().int().min(30).max(1800);
const periodicMinutes = z.number().int().min(1).max(60);
const viewerCooldownMinutes = z.number().int().min(1).max(240);
const periodicMinMessages = z.number().int().min(1).max(500);
const giftValue = z.number().min(0).max(100_000);

/**
 * 礼物答谢的合并节奏：普通互动从第一条起等这么久再合并成一轮提醒。
 * 醒目留言、上舰和大额礼物另有固定的 2 秒快速通道，不受这里影响。
 */
export const giftPaceWindows = { fast: 3000, balanced: 8000, calm: 20_000 } as const;

export const giftPaces = ['fast', 'balanced', 'calm'] as const;
const giftPace = z.enum(giftPaces);
/** 0 表示不按这项筛选。 */
const badgeLevel = z.number().int().min(0).max(40);
const payLevel = z.number().int().min(0).max(80);
const keyword = z.string().trim().min(1).max(32);
const keywordList = z.array(keyword).max(50);

/** 弹幕自动提醒：规则触发（冷场 / 有记忆的观众 / 关注词）+ 定时批量分析。 */
export const assistantSettings = z.strictObject({
  silence: z.strictObject({ enabled, seconds: silenceSeconds }),
  memoryViewers: z.strictObject({ enabled, cooldownMinutes: viewerCooldownMinutes }),
  keywords: z.strictObject({ enabled, words: keywordList }),
  periodic: z.strictObject({ enabled, minutes: periodicMinutes, minMessages: periodicMinMessages }),
  /** 礼物、醒目留言、上舰答谢：礼物达到金额（元）才提醒。 */
  gifts: z.strictObject({
    enabled,
    minValue: giftValue,
    superChat: z.boolean(),
    guard: z.boolean(),
    pace: giftPace,
  }),
  /** 进场分析：满足任一条件的观众进场时，判断是否值得互动。 */
  entry: z.strictObject({
    enabled,
    withMemory: z.boolean(),
    guard: z.boolean(),
    minBadgeLevel: badgeLevel,
    minPayLevel: payLevel,
  }),
  /** 热度变化：刚结束的一分钟弹幕量相对之前平均值突增或下滑时提醒。 */
  heat: z.strictObject({
    enabled,
    windowMinutes: z.number().int().min(3).max(30),
    spikeRatio: z.number().min(1.2).max(10),
    dropRatio: z.number().min(0).max(0.9),
    minPerMinute: z.number().int().min(1).max(1000),
    cooldownMinutes: z.number().int().min(1).max(60),
  }),
  /** 新观众第一次发言时给出欢迎话术。 */
  welcome: z.strictObject({ enabled }),
  /** 开播时推荐本场话题。 */
  liveStart: z.strictObject({ enabled }),
  /** 下播后自动复盘。 */
  liveEnd: z.strictObject({ enabled }),
  voice: z.strictObject({ inject: enabled, autoThink: enabled }),
  /** 两次提醒之间的最短间隔。 */
  cooldownSeconds: z.number().int().min(15).max(3600),
});

export type AssistantSettings = z.infer<typeof assistantSettings>;

export const defaultAssistantSettings: AssistantSettings = {
  silence: { enabled: true, seconds: 120 },
  memoryViewers: { enabled: true, cooldownMinutes: 10 },
  keywords: { enabled: false, words: [] },
  periodic: { enabled: false, minutes: 5, minMessages: 3 },
  liveStart: { enabled: true },
  liveEnd: { enabled: true },
  voice: { inject: true, autoThink: true },
  gifts: { enabled: true, minValue: 10, superChat: true, guard: true, pace: 'balanced' },
  entry: { enabled: true, withMemory: true, guard: true, minBadgeLevel: 20, minPayLevel: 30 },
  welcome: { enabled: false },
  heat: {
    enabled: true,
    windowMinutes: 10,
    spikeRatio: 2,
    dropRatio: 0.4,
    minPerMinute: 5,
    cooldownMinutes: 5,
  },
  cooldownSeconds: 60,
};

const { shape } = assistantSettings;

export const assistantSettingsUpdate = z.strictObject({
  liveStart: shape.liveStart.partial().optional(),
  liveEnd: shape.liveEnd.partial().optional(),
  voice: shape.voice.partial().optional(),
  gifts: shape.gifts.partial().optional(),
  entry: shape.entry.partial().optional(),
  welcome: shape.welcome.partial().optional(),
  heat: shape.heat.partial().optional(),
  silence: shape.silence.partial().optional(),
  memoryViewers: shape.memoryViewers.partial().optional(),
  keywords: shape.keywords.partial().optional(),
  periodic: shape.periodic.partial().optional(),
  cooldownSeconds: shape.cooldownSeconds.optional(),
});

export type AssistantSettingsUpdate = z.infer<typeof assistantSettingsUpdate>;

type AssistantSettingField = {
  [K in keyof AssistantSettings]: AssistantSettings[K] extends object
    ? `${K}.${keyof AssistantSettings[K] & string}`
    : K;
}[keyof AssistantSettings];

const groupLabels: Record<string, string> = {
  liveStart: '开播话题推荐',
  liveEnd: '下播复盘',
  voice: '主播语音',
  gifts: '礼物答谢',
  entry: '进场分析',
  welcome: '新观众欢迎',
  heat: '热度变化',
  silence: '冷场提醒',
  memoryViewers: '记忆观众发言',
  keywords: '关注词',
  periodic: '定时分析',
};

export const assistantSettingFields = {
  'liveStart.enabled': { label: '开播话题推荐', range: '布尔值（true 开启，false 关闭）' },
  'liveEnd.enabled': { label: '下播复盘', range: '布尔值（true 开启，false 关闭）' },
  'voice.inject': {
    label: '注入语音转写',
    description: '把本工作区主播的新语音转写加到助手上下文。',
    range: '布尔值（true 开启，false 关闭）',
  },
  'voice.autoThink': {
    label: '句尾自动思考',
    description: '主播说话结束后启动一轮思考。',
    range: '布尔值（true 开启，false 关闭）',
  },
  'gifts.enabled': { label: '礼物答谢', range: '布尔值（true 开启，false 关闭）' },
  'gifts.minValue': { label: '礼物最低金额', range: '0–100000 元' },
  'gifts.superChat': { label: '醒目留言答谢', range: '布尔值（true 开启，false 关闭）' },
  'gifts.guard': { label: '上舰 / 大航海答谢', range: '布尔值（true 开启，false 关闭）' },
  'gifts.pace': { label: '答谢节奏', range: 'fast（及时）、balanced（均衡）、calm（省心）' },
  'entry.enabled': { label: '进场分析', range: '布尔值（true 开启，false 关闭）' },
  'entry.withMemory': { label: '有记忆的观众进场', range: '布尔值（true 开启，false 关闭）' },
  'entry.guard': { label: '大航海成员进场', range: '布尔值（true 开启，false 关闭）' },
  'entry.minBadgeLevel': { label: '进场粉丝牌 / 粉丝团等级门槛', range: '0–40 的整数（0 关闭）' },
  'entry.minPayLevel': { label: '进场荣耀 / 财富等级门槛', range: '0–80 的整数（0 关闭）' },
  'welcome.enabled': { label: '新观众欢迎', range: '布尔值（true 开启，false 关闭）' },
  'heat.enabled': { label: '热度变化', range: '布尔值（true 开启，false 关闭）' },
  'heat.windowMinutes': { label: '热度对比窗口', range: '3–30 分钟，整数' },
  'heat.spikeRatio': { label: '热度突增倍数', range: '1.2–10 倍' },
  'heat.dropRatio': { label: '热度下滑比例', range: '0–0.9' },
  'heat.minPerMinute': { label: '热度最低平均弹幕量', range: '1–1000 条/分钟，整数' },
  'heat.cooldownMinutes': { label: '热度提醒间隔', range: '1–60 分钟，整数' },
  'silence.enabled': { label: '冷场提醒', range: '布尔值（true 开启，false 关闭）' },
  'silence.seconds': { label: '冷场提醒时长', range: '30–1800 秒，整数' },
  'memoryViewers.enabled': { label: '记忆观众发言', range: '布尔值（true 开启，false 关闭）' },
  'memoryViewers.cooldownMinutes': { label: '同一记忆观众的提醒间隔', range: '1–240 分钟，整数' },
  'keywords.enabled': { label: '关注词提醒', range: '布尔值（true 开启，false 关闭）' },
  'keywords.words': { label: '关注词列表', range: '最多 50 个词，每个词 1–32 个字符' },
  'periodic.enabled': { label: '定时分析', range: '布尔值（true 开启，false 关闭）' },
  'periodic.minutes': { label: '定时分析间隔', range: '1–60 分钟，整数' },
  'periodic.minMessages': { label: '定时分析的最少弹幕数', range: '1–500 条，整数' },
  cooldownSeconds: { label: '提醒间隔', range: '15–3600 秒，整数' },
} satisfies Record<AssistantSettingField, { label: string; range: string; description?: string }>;

const settingFields = Object.keys(assistantSettingFields) as AssistantSettingField[];

function describeSettingsIssue(issue: z.core.$ZodIssue) {
  const path = issue.path.filter(part => typeof part === 'string').join('.');
  const field = assistantSettingFields[path as AssistantSettingField];

  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map(key => `未知设置项「${path ? `${path}.` : ''}${key}」`).join('、');
  }

  if (field) {
    return `「${field.label}」的有效取值为${field.range}`;
  }

  return path ? `「${groupLabels[path] ?? path}」应为设置对象` : '直播助手设置应为对象';
}

export function parseAssistantSettingsUpdate(value: unknown): AssistantSettingsUpdate {
  const result = assistantSettingsUpdate.safeParse(value);

  if (!result.success) {
    throw new Error(result.error.issues.map(describeSettingsIssue).join('；'));
  }

  return result.data;
}

export function mergeAssistantSettings(
  current: AssistantSettings,
  input: unknown,
): AssistantSettings {
  const update = parseAssistantSettingsUpdate(input);

  const groups = Object.entries(update).map(([key, value]) => {
    const previous = current[key as keyof AssistantSettings];

    return [
      key,
      typeof value === 'object' && typeof previous === 'object'
        ? {
            ...previous,
            ...Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)),
          }
        : (value ?? previous),
    ];
  });

  return assistantSettings.parse({ ...current, ...Object.fromEntries(groups) });
}

const assistantSettingValue = z.union([z.boolean(), z.number(), z.string(), z.array(z.string())]);

const assistantSettingChange = z.object({
  field: z.enum(settingFields),
  before: assistantSettingValue,
  after: assistantSettingValue,
});

export const assistantSettingsChangeResult = z.object({
  changeId: z.uuid(),
  changes: z.array(assistantSettingChange).min(1),
});

export type AssistantSettingChange = z.infer<typeof assistantSettingChange>;

export type AssistantSettingsChangeResult = z.infer<typeof assistantSettingsChangeResult>;

function settingValue(
  settings: AssistantSettings,
  field: AssistantSettingField,
): AssistantSettingChange['before'] {
  if (field === 'cooldownSeconds') {
    return settings.cooldownSeconds;
  }

  const [group, key] = field.split('.');

  return Object.entries(
    settings[group as Exclude<keyof AssistantSettings, 'cooldownSeconds'>],
  ).find(([name]) => name === key)![1];
}

export function diffAssistantSettings(
  before: AssistantSettings,
  after: AssistantSettings,
): AssistantSettingChange[] {
  return settingFields.flatMap(field => {
    const previous = settingValue(before, field);
    const next = settingValue(after, field);

    return JSON.stringify(previous) === JSON.stringify(next)
      ? []
      : [{ field, before: previous, after: next }];
  });
}

export function revertAssistantSettings(
  current: AssistantSettings,
  changes: readonly AssistantSettingChange[],
) {
  const patch: Record<string, unknown> = {};
  const groups: Record<string, Record<string, unknown>> = {};
  const overwritten: AssistantSettingField[] = [];

  for (const { field, before, after } of changes) {
    if (JSON.stringify(settingValue(current, field)) !== JSON.stringify(after)) {
      overwritten.push(field);
    }

    const [group, key] = field.split('.');

    if (key) {
      groups[group] ??= {};
      groups[group][key] = before;
    } else {
      patch[group] = before;
    }
  }

  return { settings: mergeAssistantSettings(current, { ...patch, ...groups }), overwritten };
}

const assistantSettingsFileHeader = {
  app: 'herald',
  kind: 'assistant-settings',
  version: 1,
} as const;

const assistantSettingsFile = z.strictObject({
  app: z.literal(assistantSettingsFileHeader.app, { error: '请选择 Herald 导出的 JSON 文件' }),
  kind: z.literal(assistantSettingsFileHeader.kind, { error: '请选择直播助手设置文件' }),
  version: z.literal(assistantSettingsFileHeader.version, {
    error: '此直播助手设置文件的版本不受支持',
  }),
  exportedAt: z.iso.datetime({ error: '导出时间无效' }),
  settings: z.unknown(),
});

export function createAssistantSettingsFile(settings: AssistantSettings) {
  return { ...assistantSettingsFileHeader, exportedAt: new Date().toISOString(), settings };
}

export function parseAssistantSettingsFile(json: string): AssistantSettings {
  let value: unknown;

  try {
    value = JSON.parse(json.replace(/^\uFEFF/u, ''));
  } catch {
    throw new Error('无法解析设置文件，请选择有效的 JSON 文件');
  }

  const result = assistantSettingsFile.safeParse(value);

  if (!result.success) {
    const errors = result.error.issues.map(issue => {
      if (issue.code === 'unrecognized_keys') {
        return `文件包含未知字段：${issue.keys.join('、')}`;
      }

      return issue.path.length ? issue.message : '直播助手设置文件应为 JSON 对象';
    });

    throw new Error(errors.join('；'));
  }

  return mergeAssistantSettings(defaultAssistantSettings, result.data.settings);
}

const entryViewer = z.object({
  platform,
  viewerId: z.string(),
  viewerName: z.string().nullable(),
  identity: z.string(),
  facts: z.string().array(),
});

export type EntryViewer = z.infer<typeof entryViewer>;

const giftItem = z.object({
  platform,
  viewerId: z.string().nullable(),
  viewerName: z.string().nullable(),
  item: z.string(),
  value: z.number().nullable(),
});

export type GiftItem = z.infer<typeof giftItem>;

const currentReminderTrigger = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('silence'), seconds: z.number() }),
  z.object({
    kind: z.literal('viewer'),
    platform,
    viewerId: z.string(),
    viewerName: z.string().nullable(),
    text: z.string(),
    facts: z.string().array(),
  }),
  z.object({
    kind: z.literal('keyword'),
    platform,
    keyword: z.string(),
    viewerName: z.string().nullable(),
    text: z.string(),
  }),
  z.object({ kind: z.literal('periodic'), minutes: z.number(), count: z.number() }),
  z.object({ kind: z.literal('liveStart'), startedAt: z.number() }),
  z.object({ kind: z.literal('liveEnd'), startedAt: z.number(), endedAt: z.number() }),
  z.object({ kind: z.literal('voice') }),
  z.object({
    kind: z.literal('gift'),
    items: giftItem.array().min(1),
  }),
  z.object({
    kind: z.literal('entry'),
    viewers: entryViewer.array().min(1),
  }),
  z.object({
    kind: z.literal('heat'),
    direction: z.enum(['up', 'down']),
    current: z.number(),
    baseline: z.number(),
  }),
  z.object({
    kind: z.literal('welcome'),
    platform,
    viewerId: z.string(),
    viewerName: z.string().nullable(),
    text: z.string(),
  }),
]);

/** 已保存的单人进场提醒在读取时转成同样的观众列表。 */
const legacyEntryTrigger = entryViewer
  .extend({ kind: z.literal('entry') })
  .transform(({ kind, ...viewer }) => ({ kind, viewers: [viewer] }));

const legacyGiftTrigger = giftItem
  .extend({ kind: z.literal('gift') })
  .transform(({ kind, ...item }) => ({ kind, items: [item] }));

export const reminderTrigger = z.union([
  currentReminderTrigger,
  legacyEntryTrigger,
  legacyGiftTrigger,
]);

/** 开播推荐、下播复盘与礼物答谢必须给出结果，不能回复 SKIP。 */
export function isLifecycleTrigger(trigger: ReminderTrigger) {
  return trigger.kind === 'liveStart' || trigger.kind === 'liveEnd' || trigger.kind === 'gift';
}

/** 直播场次的显示时间，例如 11-25 20:03。 */
export function liveTime(timestamp: number) {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');

  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export type ReminderTrigger = z.infer<typeof reminderTrigger>;

type Summary = {
  [K in ReminderTrigger['kind']]: (trigger: Extract<ReminderTrigger, { kind: K }>) => string;
};

const summaries: Summary = {
  silence: trigger => `冷场 ${trigger.seconds} 秒`,
  viewer: trigger => `${trigger.viewerName ?? trigger.viewerId} 发言：${trigger.text}`,
  keyword: trigger => `关注词「${trigger.keyword}」：${trigger.text}`,
  periodic: trigger => `近 ${trigger.minutes} 分钟 ${trigger.count} 条弹幕`,
  liveStart: trigger => `${liveTime(trigger.startedAt)} 开播`,
  liveEnd: trigger => `${liveTime(trigger.startedAt)} 至 ${liveTime(trigger.endedAt)}`,
  voice: () => '主播结束说话',
  gift: ({ items }) => {
    const [first] = items;

    if (!first) {
      return '礼物答谢';
    }

    const summary = `${first.viewerName ?? '观众'} ${first.item}`;

    return items.length === 1 ? summary : `${summary} 等 ${items.length} 项互动`;
  },
  entry: ({ viewers }) => {
    const [first, second] = viewers;

    if (!first) {
      return '观众进场';
    }

    const name = first.viewerName ?? first.viewerId;

    if (!second) {
      return `${name} 进场 · ${first.identity}`;
    }

    const names = `${name}、${second.viewerName ?? second.viewerId}`;

    return viewers.length === 2 ? `${names} 进场` : `${names} 等 ${viewers.length} 人进场`;
  },
  welcome: trigger => `${trigger.viewerName ?? trigger.viewerId}：${trigger.text}`,
  heat: trigger =>
    `弹幕${trigger.direction === 'up' ? '升到' : '降到'} ${trigger.current} 条/分（之前平均 ${trigger.baseline}）`,
};

/** 聊天里提醒条目的一行摘要。 */
export function describeTrigger(trigger: ReminderTrigger) {
  const summarize = summaries[trigger.kind] as (value: ReminderTrigger) => string;

  return summarize(trigger);
}

/** 只有单一来源平台的提醒才显示该平台的图标。 */
export function reminderPlatform(trigger: ReminderTrigger) {
  if ('platform' in trigger) {
    return trigger.platform;
  }

  if (trigger.kind === 'entry' || trigger.kind === 'gift') {
    const sources = trigger.kind === 'entry' ? trigger.viewers : trigger.items;
    const [first] = sources;

    if (first && sources.every(source => source.platform === first.platform)) {
      return first.platform;
    }
  }
}
