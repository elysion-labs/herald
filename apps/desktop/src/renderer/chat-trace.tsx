import type { ConversationTrace } from '@herald/agent';
import {
  BookmarkPlus,
  Brain,
  Globe,
  History,
  MessagesSquare,
  PenLine,
  Search,
  SlidersHorizontal,
  UserRound,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';

import { CodeBlock, CodeBlockContent } from '@/components/ui/code-block';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace';

export type ChatTrace = ConversationTrace;

type ToolInput = Record<string, unknown>;

interface ToolInfo {
  label: string;
  icon: LucideIcon;
  /** 从参数里挑出最能说明这次调用的内容，显示在工具名后面。 */
  detail?: (input: ToolInput) => string | undefined;
}

const danmakuModes: Record<string, string> = {
  messages: '原文',
  viewers: '活跃观众',
  timeline: '弹幕量',
};

const browserActions: Record<string, string> = {
  list: '列出标签页',
  open: '打开',
  switch: '切换标签页',
  navigate: '前往',
  snapshot: '读取页面',
  screenshot: '截图',
  click: '点击',
  scroll: '滚动',
  close: '关闭标签页',
};

const tools: Record<string, ToolInfo> = {
  memory_search: {
    label: '搜索记忆',
    icon: Search,
    detail: input => join(text(input.query), text(input.viewerId)),
  },
  memory_remember: {
    label: '保存记忆',
    icon: BookmarkPlus,
    detail: input => text(input.fact),
  },
  query_danmaku: {
    label: '查询弹幕',
    icon: MessagesSquare,
    detail: input =>
      join(
        text(input.viewer),
        text(input.keyword) && `“${text(input.keyword)}”`,
        danmakuModes[text(input.mode) ?? 'messages'],
        `近 ${typeof input.minutes === 'number' ? input.minutes : 10} 分钟`,
      ),
  },
  viewer_profile: {
    label: '查看观众主页',
    icon: UserRound,
    detail: input => text(input.viewerId),
  },
  session_history_search: {
    label: '搜索会话历史',
    icon: History,
    detail: input => text(input.query),
  },
  browser: {
    label: '浏览器',
    icon: Globe,
    detail: input => join(browserActions[text(input.action) ?? ''], text(input.url)),
  },
  set_session_title: {
    label: '设置会话标题',
    icon: PenLine,
    detail: input => text(input.title),
  },
  get_assistant_settings: {
    label: '读取直播助手设置',
    icon: SlidersHorizontal,
  },
  update_assistant_settings: {
    label: '更新直播助手设置',
    icon: SlidersHorizontal,
  },
};

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function join(...parts: (string | undefined)[]) {
  return parts.filter(Boolean).join(' · ') || undefined;
}

function parseInput(input: string): ToolInput {
  try {
    const value: unknown = JSON.parse(input);

    return value && typeof value === 'object' ? (value as ToolInput) : {};
  } catch {
    return {};
  }
}

function toolInfo(name: string): ToolInfo {
  return tools[name] ?? { label: name, icon: Wrench };
}

/** 思考的第一句话作为标题，比“思考”两个字更能说明这一步在想什么。 */
function firstSentence(value: string) {
  const line = value.trim().split('\n', 1)[0] ?? '';

  return line.split(/(?<=[。！？.!?])/, 1)[0]?.trim() || '思考';
}

/** 失败优先于进行中，二者都不是时用默认样式。 */
function lineStatus(failed: boolean, running: boolean) {
  if (failed) {
    return 'error';
  }

  return running ? 'running' : undefined;
}

function isRunning(trace: ChatTrace, live: boolean) {
  return live && (trace.kind === 'thinking' || trace.failed === undefined);
}

function ThinkingStep({
  trace,
  running,
}: {
  trace: Extract<ChatTrace, { kind: 'thinking' }>;
  running: boolean;
}) {
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={running ? 'running' : undefined}>
          <TraceIcon>
            <Brain />
          </TraceIcon>
          <TraceTitle>{running ? '思考中' : firstSentence(trace.text)}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap">
        {trace.text}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function ToolStep({
  trace,
  running,
}: {
  trace: Extract<ChatTrace, { kind: 'tool' }>;
  running: boolean;
}) {
  const info = toolInfo(trace.name);
  const Icon = info.icon;
  const detail = info.detail?.(parseInput(trace.input));

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={lineStatus(Boolean(trace.failed), running)}>
          <TraceIcon>
            <Icon />
          </TraceIcon>
          <TraceTitle>
            {info.label}
            {detail && <span className="text-muted-foreground/70"> {detail}</span>}
          </TraceTitle>
          {trace.failed && <TraceDescription>失败</TraceDescription>}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <CodeBlock size="sm" variant={trace.failed ? 'destructive' : 'default'}>
          <CodeBlockContent wrap className="max-h-64">
            {trace.input}
          </CodeBlockContent>
        </CodeBlock>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function TraceStep({ trace, running }: { trace: ChatTrace; running: boolean }) {
  return trace.kind === 'thinking' ? (
    <ThinkingStep trace={trace} running={running} />
  ) : (
    <ToolStep trace={trace} running={running} />
  );
}

function summaryTitle(traces: readonly ChatTrace[], running: boolean) {
  const last = traces.at(-1);

  if (running && last) {
    return last.kind === 'thinking' ? '思考中' : `正在${toolInfo(last.name).label}`;
  }

  const labels = [
    ...new Set(
      traces.flatMap(trace => (trace.kind === 'tool' ? [toolInfo(trace.name).label] : [])),
    ),
  ];

  return labels.length ? labels.join('、') : '思考';
}

/**
 * 一段连续的思考和工具调用：只有一步时直接显示，多步时收成一行摘要，
 * 进行中自动展开，结束后自动收起（用户手动切换过则保持用户的选择）。
 */
export function TraceGroup({ traces, live }: { traces: readonly ChatTrace[]; live: boolean }) {
  const [open, setOpen] = useState<boolean>();

  if (traces.length === 1) {
    return (
      <Trace>
        <TraceStep trace={traces[0]} running={isRunning(traces[0], live)} />
      </Trace>
    );
  }

  const failed = traces.filter(trace => trace.kind === 'tool' && trace.failed).length;

  return (
    <Trace>
      <TraceCollapsible open={open ?? live} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>
          <TraceLine status={lineStatus(failed > 0 && !live, live)}>
            <TraceTitle>{summaryTitle(traces, live)}</TraceTitle>
            <TraceDescription>
              {traces.length} 步{failed ? `，${failed} 个失败` : ''}
            </TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Trace>
            {traces.map((trace, index) => (
              <TraceStep
                key={index}
                trace={trace}
                running={index === traces.length - 1 && isRunning(trace, live)}
              />
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
