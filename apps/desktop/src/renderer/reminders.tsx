import { describeTrigger, reminderPlatform } from '@herald/live-assistant/settings';
import type { ReminderTrigger } from '@herald/live-assistant/settings';
import { parseSuggestion, suggestToolName } from '@herald/live-assistant/suggestion';
import type { Suggestion } from '@herald/live-assistant/suggestion';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import BellRing from 'kubai-icons-react/icons/bell-ring';
import { CircleAlert, LoaderCircle, Mic, X } from 'lucide-react';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

import { usageKey } from './context-usage.tsx';
import { PlatformIcon } from './platform-icon.tsx';
import { rpc } from './rpc.ts';
import { keepSubscribed } from './subscription.ts';
import { conversationsKey, useWorkspace, workspaceKey } from './workspace-context.ts';

type AssistantEvent =
  Awaited<ReturnType<typeof rpc.assistant.watch>> extends AsyncIterable<infer Event>
    ? Event
    : never;

type ReminderTurns = Extract<AssistantEvent, { phase: 'update' }>['turns'];
type ReminderTrace = ReminderTurns[number]['traces'][number];
type ReminderFailure = Extract<AssistantEvent, { phase: 'done'; error: string }>;

export interface LiveReminder {
  conversationId: string;
  trigger: ReminderTrigger;
  turns: ReminderTurns;
}

export type ReminderVerdict = 'adopt' | 'ignore';

export interface ReminderCard {
  key: number;
  conversationId: string;
  trigger: ReminderTrigger;
  text: string;
  done: boolean;
  createdAt: number;
  /** suggest 工具提交的结构化建议；模型没有调用时只有正文。 */
  suggestion?: Suggestion;
  verdict?: ReminderVerdict;
  /** 采纳的是第几条话术。 */
  adopted?: number;
}

const keepResolved = 20;

const ReminderContext = createContext<{
  reminder?: LiveReminder;
  failure?: ReminderFailure;
  cards: ReminderCard[];
  /** 提醒订阅是否在线；断连期间正在重连。 */
  connected: boolean;
  resolveCard: (key: number, verdict: ReminderVerdict, adopted?: number) => void;
  dismissFailure: () => void;
}>({ cards: [], connected: true, resolveCard: () => undefined, dismissFailure: () => undefined });

const triggerLabels: Record<ReminderTrigger['kind'], string> = {
  silence: '冷场提醒',
  viewer: '观众提醒',
  keyword: '关注词提醒',
  periodic: '弹幕分析',
  liveStart: '开播话题',
  liveEnd: '下播复盘',
  voice: '句尾自动思考',
  gift: '答谢',
  entry: '进场分析',
  welcome: '新观众',
  heat: '热度变化',
};

/** 从这一轮的工具调用里取出 suggest 的参数。 */
export function suggestionOf(turns: readonly { traces: readonly ReminderTrace[] }[]) {
  return parseSuggestion(
    turns.flatMap(turn =>
      turn.traces.flatMap(trace =>
        trace.kind === 'tool' && trace.name === suggestToolName ? [trace.input] : [],
      ),
    ),
  );
}

export function reminderLabel(trigger: ReminderTrigger) {
  return trigger.kind === 'entry' && trigger.viewers.length > 1
    ? '批量进场分析'
    : triggerLabels[trigger.kind];
}

/** 按工作区订阅提醒，让下播归档和切换页面时收到的失败仍可见。 */
export function ReminderProvider({ children }: { children: ReactNode }) {
  const { id: workspaceId } = useWorkspace();
  const client = useQueryClient();
  const [reminder, setReminder] = useState<LiveReminder>();
  const [failure, setFailure] = useState<ReminderFailure>();
  const [cards, setCards] = useState<ReminderCard[]>([]);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let key = 0;
    let online = true;

    void keepSubscribed({
      signal,
      async run(subscribed) {
        const stream = await rpc.assistant.watch({ workspaceId }, { signal });
        subscribed();

        for await (const event of stream) {
          const { conversationId } = event;

          if (event.phase === 'start') {
            setReminder({ conversationId, trigger: event.trigger, turns: [] });
            key += 1;

            const card = {
              key,
              conversationId,
              trigger: event.trigger,
              text: '',
              done: false,
              createdAt: Date.now(),
            };

            // 卡片跨会话保留（下播归档后仍能回看），只裁掉较早的已处理卡片。
            setCards(current => {
              const kept = new Set(
                current
                  .filter(item => item.verdict)
                  .slice(-keepResolved)
                  .map(item => item.key),
              );

              return [...current.filter(item => !item.verdict || kept.has(item.key)), card];
            });
          } else if (event.phase === 'update') {
            setReminder(current =>
              current?.conversationId === conversationId
                ? { ...current, turns: event.turns }
                : current,
            );
            const text = event.turns.map(turn => turn.text).join('\n');
            const currentKey = key;
            setCards(current =>
              current.map(card => (card.key === currentKey ? { ...card, text } : card)),
            );
          } else {
            if (event.error !== undefined) {
              setFailure(event);
            }

            const currentKey = key;
            setCards(current =>
              event.delivered
                ? current.map(card => (card.key === currentKey ? { ...card, done: true } : card))
                : current.filter(card => card.key !== currentKey),
            );
            await Promise.all([
              client.invalidateQueries({
                queryKey: [...workspaceKey(workspaceId), 'history', conversationId],
              }),
              client.invalidateQueries({ queryKey: usageKey(workspaceId, conversationId) }),
              client.invalidateQueries({ queryKey: conversationsKey(workspaceId) }),
            ]);
            setReminder(current =>
              current?.conversationId === conversationId ? undefined : current,
            );
          }
        }
      },
      onConnected() {
        if (!online) {
          void client.invalidateQueries({ queryKey: workspaceKey(workspaceId) });
        }

        online = true;
        setConnected(true);
      },
      onDisconnected(error) {
        console.error('提醒订阅失败', error);

        // 重连失败时不重复清理，只在刚断开时处理一次。
        if (!online) {
          return;
        }

        online = false;
        setConnected(false);
        // 断连期间进行中的提醒收不到结束事件，清掉未完成的卡片并刷新会话记录。
        setReminder(undefined);
        setCards(current => current.filter(card => card.done || card.verdict));
        void client.invalidateQueries({ queryKey: workspaceKey(workspaceId) });
      },
    });

    return () => {
      controller.abort();
      setConnected(true);
    };
  }, [client, workspaceId]);

  return (
    <ReminderContext
      value={{
        reminder,
        failure,
        cards,
        connected,
        resolveCard: (key, verdict, adopted) =>
          setCards(current =>
            current.map(card => (card.key === key ? { ...card, verdict, adopted } : card)),
          ),
        dismissFailure: () => setFailure(undefined),
      }}
    >
      {children}
    </ReminderContext>
  );
}

export function useReminderConnection() {
  return useContext(ReminderContext).connected;
}

export function useReminderCards(conversationId?: string) {
  const { cards, resolveCard } = useContext(ReminderContext);

  return { cards: cards.filter(card => card.conversationId === conversationId), resolveCard };
}

/** 工作区内所有会话的建议卡片，直播建议栏用它跨场次显示。 */
export function useWorkspaceReminderCards() {
  return useContext(ReminderContext).cards;
}

export function useLiveReminder(conversationId: string) {
  const { reminder } = useContext(ReminderContext);

  return reminder?.conversationId === conversationId ? reminder : undefined;
}

export function ReminderFailureCard({
  conversationId,
  isAssistant,
}: {
  conversationId?: string;
  isAssistant: boolean;
}) {
  const { failure, dismissFailure } = useContext(ReminderContext);

  const isVisible =
    failure?.conversationId === conversationId ||
    (isAssistant && failure?.trigger.kind === 'liveEnd');

  if (!failure || !isVisible) {
    return null;
  }

  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pt-3">
      <div className="reminder-card">
        <div className="flex min-w-0 items-start gap-2">
          <div role="alert" className="min-w-0 flex-1 space-y-0.5">
            <p className="text-destructive flex items-center gap-1.5 text-xs font-medium">
              <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
              {triggerLabels[failure.trigger.kind]}失败
            </p>
            <p className="text-foreground/90 text-[13px] wrap-anywhere">{failure.error}</p>
          </div>
          {failure.errorCode === 'PRECONDITION_FAILED' && (
            <Link
              to="/settings"
              search={{ section: 'models' }}
              className="text-foreground shrink-0 text-xs leading-6 underline underline-offset-3"
            >
              去设置
            </Link>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭提醒失败提示"
            onClick={dismissFailure}
          >
            <X />
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 聊天流里的提醒条目：触发原因一行，后面跟 Herald 的建议。 */
export function ReminderItem({
  trigger,
  live = false,
}: {
  trigger: ReminderTrigger;
  live?: boolean;
}) {
  const platform = reminderPlatform(trigger);
  const summary = describeTrigger(trigger);

  const label = reminderLabel(trigger);
  const isVoice = trigger.kind === 'voice';

  return (
    <div className="reminder-item mx-auto flex w-full max-w-3xl items-center gap-2 px-6 pb-3">
      <span className="bg-secondary/70 flex min-w-0 items-center gap-2 rounded-full py-1 pr-3 pl-1.5 text-xs">
        {platform && <PlatformIcon platform={platform} size={16} />}
        {isVoice && <Mic className="size-4 shrink-0" aria-hidden="true" />}
        {!platform && !isVoice && <BellRing size={16} color="#F59E0B" className="shrink-0" />}
        <span className="text-foreground/90 shrink-0 font-medium">{label}</span>
        <span className="text-muted-foreground min-w-0 truncate" title={summary}>
          {summary}
        </span>
      </span>
      {live && (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
          <LoaderCircle className="size-3.5 animate-spin" />
          {isVoice ? '正在思考' : '正在根据弹幕准备建议'}
        </span>
      )}
    </div>
  );
}
