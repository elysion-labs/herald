import { Link } from '@tanstack/react-router';
import { Anchor, ArrowDown, Gift } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

import { platformLabels } from '../shared/platforms.ts';
import { RoomIndicators, shortPlatformLabels, useRooms } from './live-status.tsx';
import { rpc } from './rpc.ts';
import { keepSubscribed } from './subscription.ts';
import { useWorkspace } from './workspace-context.ts';

type LiveEntries =
  Awaited<ReturnType<typeof rpc.rooms.watch>> extends AsyncIterable<infer Batch> ? Batch : never;
type LiveEntry = LiveEntries[number];

const keep = 200;

function useDanmaku(bindingKey: string) {
  const { id: workspaceId } = useWorkspace();
  const [snapshot, setSnapshot] = useState<{ key: string; entries: LiveEntries }>();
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
        let recent: LiveEntries | undefined;

        for await (const batch of stream) {
          recent = recent
            ? [...recent, ...batch]
                .sort((left, right) => left.receivedAt - right.receivedAt)
                .slice(-keep)
            : batch.slice(-keep);
          setSnapshot({ key: bindingKey, entries: recent });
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
    entries: snapshot?.key === bindingKey ? snapshot.entries : [],
    disconnected: disconnected === bindingKey,
  };
}

/** 直播页最右侧的实时弹幕栏。 */
export function DanmakuPanel() {
  const { data: rooms, isPending, isError } = useRooms();
  const bindingKey = rooms?.map(room => `${room.platform}:${room.roomId}`).join(',') ?? '';
  const { entries, disconnected } = useDanmaku(bindingKey);
  const list = useRef<HTMLOListElement>(null);
  const [following, setFollowing] = useState(true);
  const showPlatform = (rooms?.length ?? 0) > 1;

  useLayoutEffect(() => {
    const node = list.current;

    if (node && following) {
      node.scrollTop = node.scrollHeight;
    }
  }, [entries, following]);

  return (
    <aside id="live-danmaku" className="danmaku-panel" aria-label="实时弹幕">
      <header className="danmaku-header">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-sm font-medium">实时弹幕</h2>
          {Boolean(rooms?.length) && <RoomIndicators rooms={rooms} compact />}
        </div>
      </header>
      <ConnectionNotice disconnected={disconnected} />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {entries.length === 0 ? (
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
            {entries.map(entry => (
              <DanmakuRow key={entry.evidenceId} entry={entry} showPlatform={showPlatform} />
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
            回到最新
          </Button>
        )}
      </div>
    </aside>
  );
}

function DanmakuRow({ entry, showPlatform }: { entry: LiveEntry; showPlatform: boolean }) {
  const { kind, platform } = entry;
  const { author, text, amount } = danmakuContent(entry);

  return (
    <li
      className="danmaku-row"
      data-kind={kind}
      title={new Date(entry.receivedAt).toLocaleTimeString('zh-CN')}
    >
      <div className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs">
        {kind === 'gift' && <Gift aria-hidden="true" className="size-3 shrink-0" />}
        {kind === 'guard' && <Anchor aria-hidden="true" className="size-3 shrink-0" />}
        {kind === 'superChat' && <span className="danmaku-sc-label shrink-0">SC</span>}
        <span className="truncate">{author}</span>
        {showPlatform && (
          <span className="danmaku-source" aria-label={platformLabels[platform]}>
            {shortPlatformLabels[platform]}
          </span>
        )}
        {kind === 'superChat' && (
          <span className="text-foreground ml-auto shrink-0 font-medium tabular-nums">
            {amount}
          </span>
        )}
      </div>
      <p className="text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {text}
        {kind !== 'superChat' && amount !== null && (
          <span className="text-muted-foreground ml-2 inline-block tabular-nums">{amount}</span>
        )}
      </p>
    </li>
  );
}

function danmakuContent(entry: LiveEntry) {
  if (entry.kind === 'message') {
    return { author: entry.authorName ?? entry.authorId ?? '观众', text: entry.text, amount: null };
  }

  const author = entry.viewer.name ?? entry.viewer.id ?? '观众';
  const amount = entry.value === null ? null : `¥${formatYuan(entry.value)}`;

  if (entry.kind === 'gift') {
    return { author, text: `赠送 ${entry.giftName} ×${entry.count}`, amount };
  }

  if (entry.kind === 'guard') {
    return { author, text: `开通 ${entry.guardName}`, amount };
  }

  return { author, text: entry.text, amount };
}

/** 订阅断开后提示正在重连，避免把停住的列表误认为没人发言。 */
function ConnectionNotice({ disconnected }: { disconnected: boolean }) {
  if (!disconnected) {
    return null;
  }

  return (
    <p role="status" className="text-muted-foreground border-b px-3.5 py-2 text-xs">
      弹幕连接已中断，正在重连…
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
        search={{ section: 'platforms' }}
        className="text-foreground underline underline-offset-3"
      >
        去绑定
      </Link>
    </span>
  );
}

const yuan = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, useGrouping: false });

/** 金额最多保留两位小数，避免浮点误差直接显示出来。 */
function formatYuan(value: number) {
  return yuan.format(value);
}
