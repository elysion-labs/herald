import { describeTrigger, reminderPlatform } from '@herald/live-assistant/settings';
import { useMutation } from '@tanstack/react-query';
import BellRing from 'kubai-icons-react/icons/bell-ring';
import { Check, ChevronDown, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Trace, TraceLine, TraceTitle } from '@/components/ui/trace';

import { ChatMarkdown } from './chat-markdown.tsx';
import { PlatformIcon } from './platform-icon.tsx';
import { reminderLabel, useReminderCards, useReminderConnection } from './reminders.tsx';
import type { ReminderCard, ReminderVerdict } from './reminders.tsx';
import { rpc } from './rpc.ts';
import { useWorkspace } from './workspace-context.ts';

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 采纳 / 忽略：反馈会在该会话下次运行时交给 agent，用于调整之后的建议。 */
function CardFeedback({ conversationId, card }: { conversationId: string; card: ReminderCard }) {
  const { id: workspaceId } = useWorkspace();
  const { resolveCard } = useReminderCards(conversationId);

  const send = useMutation({
    mutationFn: (next: ReminderVerdict) =>
      rpc.assistant.feedback({
        workspaceId,
        conversationId,
        verdict: next,
        summary: `${describeTrigger(card.trigger)}：${card.text.slice(0, 120)}`.slice(0, 300),
      }),
    onSuccess: (_, next) => resolveCard(card.key, next),
  });

  return (
    <div className="flex gap-1.5">
      <Button
        size="xs"
        variant="secondary"
        className="rounded-md"
        disabled={send.isPending}
        onClick={() => send.mutate('adopt')}
      >
        <ThumbsUp data-icon="inline-start" />
        采纳
      </Button>
      <Button
        size="xs"
        variant="ghost"
        className="text-muted-foreground hover:text-foreground rounded-md"
        disabled={send.isPending}
        onClick={() => send.mutate('ignore')}
      >
        <ThumbsDown data-icon="inline-start" />
        忽略
      </Button>
    </div>
  );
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

function VerdictMark({ verdict }: { verdict: ReminderVerdict }) {
  return (
    <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
      {verdict === 'adopt' ? <Check className="size-3.5" /> : <X className="size-3.5" />}
      {verdict === 'adopt' ? '已采纳' : '已忽略'}
    </span>
  );
}

/** 已处理的建议收成一行，点开可以回看原文。 */
function ResolvedCard({ card, verdict }: { card: ReminderCard; verdict: ReminderVerdict }) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <li className="suggestion-card" data-state="resolved">
        <CollapsibleTrigger className="group/card flex w-full min-w-0 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <CardHeader card={card} />
          </span>
          <VerdictMark verdict={verdict} />
          <ChevronDown className="text-muted-foreground size-3.5 shrink-0 transition-transform group-aria-expanded/card:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent className="suggestion-body">
          <ChatMarkdown content={card.text} streaming={false} />
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

export function SuggestionCard({
  conversationId,
  card,
}: {
  conversationId: string;
  card: ReminderCard;
}) {
  if (card.verdict) {
    return <ResolvedCard card={card} verdict={card.verdict} />;
  }

  return (
    <li className="suggestion-card" data-state={card.done ? 'ready' : 'pending'}>
      <CardHeader card={card} />
      {card.text ? (
        <div className="suggestion-body">
          <ChatMarkdown content={card.text} streaming={!card.done} />
        </div>
      ) : (
        <Trace>
          <TraceLine status="running">
            <TraceTitle>正在准备建议…</TraceTitle>
          </TraceLine>
        </Trace>
      )}
      {card.done && <CardFeedback conversationId={conversationId} card={card} />}
    </li>
  );
}

/** 最新的建议在最上面；已处理的收起，留给待处理的建议更多空间。 */
export function SuggestionList({
  conversationId,
  cards,
  className,
}: {
  conversationId: string;
  cards: ReminderCard[];
  className?: string;
}) {
  return (
    <ol className={className} aria-label="直播建议">
      {cards.toReversed().map(card => (
        <SuggestionCard key={card.key} conversationId={conversationId} card={card} />
      ))}
    </ol>
  );
}

/** 直播页里聊天和弹幕之间的建议栏。 */
export function SuggestionPanel({ conversationId }: { conversationId: string }) {
  const { cards } = useReminderCards(conversationId);
  const connected = useReminderConnection();
  const pending = cards.filter(card => !card.verdict).length;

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
          conversationId={conversationId}
          cards={cards}
          className="suggestion-list grid min-h-0 flex-1 content-start gap-2 overflow-y-auto p-3"
        />
      )}
    </aside>
  );
}
