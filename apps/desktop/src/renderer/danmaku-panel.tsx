import { Link } from '@tanstack/react-router';
import { ArrowDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

import { platformLabels } from '../shared/platforms.ts';
import { AssistantReminders } from './assistant-mode.tsx';
import { RoomIndicators, shortPlatformLabels, useRooms } from './live-status.tsx';
import { useReminderConnection } from './reminders.tsx';
import { rpc } from './rpc.ts';
import { keepSubscribed } from './subscription.ts';
import { useWorkspace } from './workspace-context.ts';

type LiveMessages =
  Awaited<ReturnType<typeof rpc.rooms.watch>> extends AsyncIterable<infer Batch> ? Batch : never;

const keep = 200;

function useDanmaku(bindingKey: string) {
  const { id: workspaceId } = useWorkspace();
  const [snapshot, setSnapshot] = useState<{ key: string; messages: LiveMessages }>();
  const [disconnected, setDisconnected] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void keepSubscribed({
      signal,
      async run(connected) {
        const stream = await rpc.rooms.watch({ workspaceId }, { signal });
        connected();
        // 每次订阅的第一批是服务端快照，用它替换断连前的旧列表。
        let recent: LiveMessages | undefined;

        for await (const batch of stream) {
          recent = recent ? [...recent, ...batch].slice(-keep) : batch.slice(-keep);
          setSnapshot({ key: bindingKey, messages: recent });
        }
      },
      onConnected: () => setDisconnected(undefined),
      onDisconnected(error) {
        console.error('弹幕订阅失败', error);
        setDisconnected(bindingKey);
      },
    });

    return () => {
      controller.abort();
      setDisconnected(undefined);
    };
  }, [workspaceId, bindingKey]);

  return {
    messages: snapshot?.key === bindingKey ? snapshot.messages : [],
    disconnected: disconnected === bindingKey,
  };
}

/** 助手会话里位于聊天与浏览器之间的实时弹幕栏，顶部是最新的提醒。 */
export function DanmakuPanel({ conversationId }: { conversationId: string }) {
  const { data: rooms, isPending, isError } = useRooms();
  const bindingKey = rooms?.map(room => `${room.platform}:${room.roomId}`).join(',') ?? '';
  const { messages, disconnected } = useDanmaku(bindingKey);
  const remindersDisconnected = !useReminderConnection();
  const list = useRef<HTMLOListElement>(null);
  const [following, setFollowing] = useState(true);
  const showPlatform = (rooms?.length ?? 0) > 1;

  useLayoutEffect(() => {
    const node = list.current;

    if (node && following) {
      node.scrollTop = node.scrollHeight;
    }
  }, [messages, following]);

  return (
    <aside id="live-danmaku" className="danmaku-panel" aria-label="实时弹幕">
      <header className="danmaku-header">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-sm font-medium">实时弹幕</h2>
          {Boolean(rooms?.length) && <RoomIndicators rooms={rooms} compact />}
        </div>
      </header>
      <ConnectionNotice danmaku={disconnected} reminders={remindersDisconnected} />
      <AssistantReminders conversationId={conversationId} />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {messages.length === 0 ? (
          <p className="text-muted-foreground grid flex-1 place-items-center px-6 py-10 text-center text-xs">
            <DanmakuEmpty bound={Boolean(rooms?.length)} pending={isPending} error={isError} />
          </p>
        ) : (
          <ol
            ref={list}
            className="danmaku-list min-h-0 flex-1 overflow-y-auto px-3.5 py-2"
            aria-live="polite"
            onScroll={event => {
              const node = event.currentTarget;
              setFollowing(node.scrollHeight - node.scrollTop - node.clientHeight < 24);
            }}
          >
            {messages.map(message => (
              <li
                key={message.evidenceId}
                className="danmaku-row"
                title={new Date(message.receivedAt).toLocaleTimeString('zh-CN')}
              >
                <div className="text-muted-foreground flex min-w-0 items-baseline gap-2 text-xs">
                  <span className="truncate">
                    {message.authorName ?? message.authorId ?? '观众'}
                  </span>
                  {showPlatform && (
                    <span className="danmaku-source" aria-label={platformLabels[message.platform]}>
                      {shortPlatformLabels[message.platform]}
                    </span>
                  )}
                </div>
                <p className="text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap">
                  {message.text}
                </p>
              </li>
            ))}
          </ol>
        )}
        {!following && (
          <Button
            size="xs"
            variant="secondary"
            className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow"
            onClick={() => setFollowing(true)}
          >
            <ArrowDown data-icon="inline-start" />
            新弹幕
          </Button>
        )}
      </div>
    </aside>
  );
}

/** 订阅断开后提示正在重连，避免把停住的列表误认为没人发言。 */
function ConnectionNotice({ danmaku, reminders }: { danmaku: boolean; reminders: boolean }) {
  if (!danmaku && !reminders) {
    return null;
  }

  const lost = [danmaku && '弹幕', reminders && '提醒'].filter(Boolean).join('和');

  return (
    <p role="status" className="text-muted-foreground border-b px-3.5 py-2 text-xs">
      {lost}连接已中断，正在重连…
    </p>
  );
}

function DanmakuEmpty({
  bound,
  pending,
  error,
}: {
  bound: boolean;
  pending: boolean;
  error: boolean;
}) {
  if (pending) {
    return '正在读取直播间…';
  }

  if (error) {
    return '无法读取直播间';
  }

  if (bound) {
    return '暂时还没有弹幕';
  }

  return (
    <span>
      还没有绑定直播间。
      <Link
        to="/settings"
        search={{ section: 'rooms' }}
        className="text-foreground underline underline-offset-3"
      >
        去绑定
      </Link>
    </span>
  );
}
