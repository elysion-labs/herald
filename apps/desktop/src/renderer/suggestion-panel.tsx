import { describeTrigger, reminderPlatform } from '@herald/live-assistant/settings';
import type { Suggestion } from '@herald/live-assistant/suggestion';
import { useMutation } from '@tanstack/react-query';
import BellRing from 'kubai-icons-react/icons/bell-ring';
import {
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  ExternalLink,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Trace, TraceLine, TraceTitle } from '@/components/ui/trace';

import { ChatMarkdown } from './chat-markdown.tsx';
import { PlatformIcon } from './platform-icon.tsx';
import {
  reminderLabel,
  useReminderCards,
  useReminderConnection,
  useWorkspaceReminderCards,
} from './reminders.tsx';
import type { ReminderCard, ReminderVerdict } from './reminders.tsx';
import { rpc } from './rpc.ts';
import { useWorkspace } from './workspace-context.ts';

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }

    const timer = setTimeout(() => setCopied(false), 1500);

    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      size="icon-xs"
      variant="ghost"
      className="text-muted-foreground hover:text-foreground rounded-md"
      aria-label={copied ? '已复制' : '复制话术'}
      title={copied ? '已复制' : '复制话术'}
      onClick={() =>
        void navigator.clipboard
          .writeText(value)
          .then(() => setCopied(true))
          .catch(() => undefined)
      }
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}

/** 话题来源：在系统默认浏览器打开，不占用直播用的内置浏览器。 */
function SourceLink({ url, label }: { url: string; label?: string }) {
  const text = label ?? new URL(url).hostname;

  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex min-w-0 items-center gap-1 justify-self-start rounded-sm text-left text-xs font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2"
      title={url}
      onClick={() => void rpc.app.openExternal(url).catch(() => undefined)}
    >
      <span className="truncate">{text}</span>
      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
    </button>
  );
}

/**
 * 话术列表：对象、一句可以直接说的话、一行理由。
 * 卡片里传入 onAdopt 时每条都能单独采纳；聊天记录里只能复制。
 */
export function SuggestionLines({
  suggestion,
  adopted,
  onAdopt,
  disabled,
}: {
  suggestion: Suggestion;
  adopted?: number;
  onAdopt?: (index: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-2">
      {suggestion.items.length > 0 && (
        <ol className="suggestion-lines">
          {suggestion.items.map((item, index) => (
            <li
              key={index}
              className="suggestion-line"
              data-adopted={adopted === index || undefined}
            >
              <div className="grid min-w-0 flex-1 gap-0.5">
                {item.url ? (
                  <SourceLink url={item.url} label={item.target} />
                ) : (
                  item.target && (
                    <p className="text-muted-foreground truncate text-xs font-medium">
                      {item.target}
                    </p>
                  )
                )}
                <p className="text-foreground text-sm leading-relaxed">{item.line}</p>
                {item.reason && (
                  <p className="text-muted-foreground/80 line-clamp-2 text-xs" title={item.reason}>
                    {item.reason}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 self-start">
                {adopted === index && (
                  <Check className="text-muted-foreground size-3.5" aria-label="已采纳" />
                )}
                <CopyButton value={item.line} />
                {onAdopt && (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="text-muted-foreground hover:text-foreground rounded-md"
                    aria-label="采纳这条"
                    title="采纳这条"
                    disabled={disabled}
                    onClick={() => onAdopt(index)}
                  >
                    <ThumbsUp />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {suggestion.note && (
        <p className="suggestion-note">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>{suggestion.note}</span>
        </p>
      )}
    </div>
  );
}

/** 采纳 / 忽略：反馈会在该会话下次运行时交给 agent，用于调整之后的建议。 */
function useCardFeedback(card: ReminderCard, feedbackId: string) {
  const { id: workspaceId } = useWorkspace();
  const { resolveCard } = useReminderCards(card.conversationId);

  return useMutation({
    mutationFn: ({ verdict, index }: { verdict: ReminderVerdict; index?: number }) => {
      const item = index === undefined ? undefined : card.suggestion?.items[index];

      const content = item
        ? `${item.target ? `对${item.target}说` : ''}「${item.line}」`
        : (card.suggestion?.items.map(line => line.line).join(' / ') ?? card.text);

      return rpc.assistant.feedback({
        workspaceId,
        conversationId: feedbackId,
        verdict,
        summary: `${describeTrigger(card.trigger)}：${content.slice(0, 200)}`.slice(0, 300),
      });
    },
    onSuccess: (_, { verdict, index }) => resolveCard(card.key, verdict, index),
  });
}

function CardHeader({ card }: { card: ReminderCard }) {
  const platform = reminderPlatform(card.trigger);
  const summary = describeTrigger(card.trigger);

  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs">
      {platform ? (
        <PlatformIcon platform={platform} size={14} />
      ) : (
        <BellRing size={14} color="#F59E0B" className="shrink-0" />
      )}
      <span className="text-foreground/90 shrink-0 font-medium">{reminderLabel(card.trigger)}</span>
      <span className="text-muted-foreground min-w-0 truncate" title={summary}>
        {summary}
      </span>
      <time className="text-muted-foreground/70 ml-auto shrink-0 tabular-nums">
        {clock.format(card.createdAt)}
      </time>
    </div>
  );
}

/** 有结构化建议时正文只是过程或复盘全文，收起来按需查看。 */
function FullText({ text }: { text: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group/full text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs transition-colors">
        <ChevronDown className="size-3.5 transition-transform group-aria-expanded/full:rotate-180" />
        完整内容
      </CollapsibleTrigger>
      <CollapsibleContent className="suggestion-body pt-2">
        <ChatMarkdown content={text} streaming={false} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function CardContent({
  card,
  onAdopt,
  disabled,
}: {
  card: ReminderCard;
  onAdopt?: (index: number) => void;
  disabled?: boolean;
}) {
  const { suggestion, text, done } = card;

  if (suggestion) {
    return (
      <>
        <SuggestionLines
          suggestion={suggestion}
          adopted={card.adopted}
          onAdopt={onAdopt}
          disabled={disabled}
        />
        {done && text.trim() && <FullText text={text} />}
      </>
    );
  }

  // 没有调用 suggest 时只在完成后显示正文，避免把“我先查一下”这类过程闪给主播。
  if (done && text.trim()) {
    return (
      <div className="suggestion-body">
        <ChatMarkdown content={text} streaming={false} />
      </div>
    );
  }

  return (
    <Trace>
      <TraceLine status="running">
        <TraceTitle>正在准备建议…</TraceTitle>
      </TraceLine>
    </Trace>
  );
}

function VerdictMark({ card, verdict }: { card: ReminderCard; verdict: ReminderVerdict }) {
  const target =
    card.adopted === undefined ? undefined : card.suggestion?.items[card.adopted]?.target;

  return (
    <span className="text-muted-foreground flex min-w-0 shrink-0 items-center gap-1 text-xs">
      {verdict === 'adopt' ? <Check className="size-3.5" /> : <X className="size-3.5" />}
      {verdict === 'adopt' ? '已采纳' : '已忽略'}
      {target && <span className="max-w-20 truncate">· {target}</span>}
    </span>
  );
}

/** 已处理的建议收成一行，点开可以回看。 */
function ResolvedCard({ card, verdict }: { card: ReminderCard; verdict: ReminderVerdict }) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <li className="suggestion-card" data-state="resolved">
        <CollapsibleTrigger className="group/card flex w-full min-w-0 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <CardHeader card={card} />
          </span>
          <VerdictMark card={card} verdict={verdict} />
          <ChevronDown className="text-muted-foreground size-3.5 shrink-0 transition-transform group-aria-expanded/card:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent className="suggestion-resolved-body grid gap-2">
          <CardContent card={card} />
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

export function SuggestionCard({
  card,
  feedbackId = card.conversationId,
}: {
  card: ReminderCard;
  /** 反馈记到哪个会话；上一场归档后不会再运行，所以记到当前的助手会话。 */
  feedbackId?: string;
}) {
  const feedback = useCardFeedback(card, feedbackId);
  const canAdoptLines = card.done && Boolean(card.suggestion?.items.length);

  if (card.verdict) {
    return <ResolvedCard card={card} verdict={card.verdict} />;
  }

  return (
    <li className="suggestion-card" data-state={card.done ? 'ready' : 'pending'}>
      <CardHeader card={card} />
      <CardContent
        card={card}
        onAdopt={canAdoptLines ? index => feedback.mutate({ verdict: 'adopt', index }) : undefined}
        disabled={feedback.isPending}
      />
      {card.done && (
        <div className="flex gap-1.5">
          {!canAdoptLines && (
            <Button
              size="xs"
              variant="secondary"
              className="rounded-md"
              disabled={feedback.isPending}
              onClick={() => feedback.mutate({ verdict: 'adopt' })}
            >
              <ThumbsUp data-icon="inline-start" />
              采纳
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground rounded-md"
            disabled={feedback.isPending}
            onClick={() => feedback.mutate({ verdict: 'ignore' })}
          >
            <ThumbsDown data-icon="inline-start" />
            {canAdoptLines ? '都不用' : '忽略'}
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * 最新的建议在最上面；已处理的收起，留给待处理的建议更多空间。
 * 传入 currentId 时，之前场次的卡片前面加一条分隔。
 */
export function SuggestionList({
  cards,
  currentId,
  className,
}: {
  cards: ReminderCard[];
  currentId?: string;
  className?: string;
}) {
  // 待处理的在前（最新的在最上面），已处理的统一排到后面。
  const newest = cards.toReversed();
  const pending = newest.filter(card => !card.verdict);
  const resolved = newest.filter(card => card.verdict);

  return (
    <ol className={className} aria-label="直播建议">
      {pending.map((card, index) => {
        const previous = pending[index - 1];

        const earlier =
          currentId !== undefined &&
          card.conversationId !== currentId &&
          card.conversationId !== previous?.conversationId;

        return (
          <Fragment key={card.key}>
            {earlier && (
              <li className="suggestion-divider" aria-hidden="true">
                上一场
              </li>
            )}
            <SuggestionCard card={card} feedbackId={currentId} />
          </Fragment>
        );
      })}
      {resolved.length > 0 && pending.length > 0 && (
        <li className="suggestion-divider" aria-hidden="true">
          已处理
        </li>
      )}
      {resolved.map(card => (
        <SuggestionCard key={card.key} card={card} feedbackId={currentId} />
      ))}
    </ol>
  );
}

/** 直播页里聊天和弹幕之间的建议栏。 */
export function SuggestionPanel({ conversationId }: { conversationId: string }) {
  // 下播会把会话归档并换一个新的助手会话，这里不按会话过滤，上一场的建议仍然保留。
  const cards = useWorkspaceReminderCards();
  const connected = useReminderConnection();
  const pending = cards.filter(card => card.done && !card.verdict).length;

  return (
    <aside className="suggestion-panel" aria-label="直播建议">
      <header className="danmaku-header">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-sm font-medium">直播建议</h2>
          <p className="text-muted-foreground text-xs tabular-nums">
            {pending > 0 ? `${pending} 条待处理` : '暂无待处理'}
          </p>
        </div>
      </header>
      {!connected && (
        <p role="status" className="text-muted-foreground border-b px-3.5 py-2 text-xs">
          提醒连接已中断，正在重连…
        </p>
      )}
      {cards.length === 0 ? (
        <p className="text-muted-foreground grid flex-1 place-items-center px-6 py-10 text-center text-xs leading-relaxed">
          观众进场、冷场或命中关注词时，
          <br />
          建议会出现在这里
        </p>
      ) : (
        <SuggestionList
          cards={cards}
          currentId={conversationId}
          className="suggestion-list grid min-h-0 flex-1 content-start gap-2 overflow-y-auto p-3"
        />
      )}
    </aside>
  );
}
