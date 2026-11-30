/** 后台提醒通过这个工具把建议交给主播，卡片只渲染它的参数。 */
export const suggestToolName = 'suggest';

export interface SuggestionItem {
  /** 对谁说或关于什么：观众昵称、话题名；冷场暖场这类没有对象时为空。 */
  target?: string;
  /** 主播可以直接说出口的一句话。 */
  line: string;
  /** 为什么这么说，一句话。 */
  reason?: string;
  /** 话题来源网页（热榜条目、视频、新闻等），主播点开可以核对。 */
  url?: string;
}

/** 只接受 http(s) 链接，避免卡片里出现 javascript: 之类的地址。 */
function link(value: unknown) {
  const url = typeof value === 'string' ? URL.parse(value.trim()) : null;

  return url && /^https?:$/.test(url.protocol) ? url.href : undefined;
}

export interface Suggestion {
  items: SuggestionItem[];
  /** 需要主播留意的事，例如没兑现的【待办】。 */
  note?: string;
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * 宽松解析工具参数：流式输出时参数可能只写了一半，只保留已经有话术的条目。
 * 同一轮多次调用时按顺序合并。
 */
export function parseSuggestion(inputs: readonly string[]): Suggestion | undefined {
  const items: SuggestionItem[] = [];
  let note: string | undefined;

  for (const input of inputs) {
    let value: unknown;

    try {
      value = JSON.parse(input);
    } catch {
      continue;
    }

    if (!value || typeof value !== 'object') {
      continue;
    }

    const record = value as { items?: unknown; note?: unknown };

    for (const item of Array.isArray(record.items) ? record.items : []) {
      const entry = (item ?? {}) as Record<string, unknown>;
      const line = text(entry.line);

      if (line) {
        items.push({
          target: text(entry.target),
          line,
          reason: text(entry.reason),
          url: link(entry.url),
        });
      }
    }

    note = text(record.note) ?? note;
  }

  return items.length || note ? { items, note } : undefined;
}
