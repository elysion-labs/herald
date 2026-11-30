import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import BroadcastIcon from 'kubai-icons-react/icons/radio-tower';
import { LoaderCircle, Radio, Square } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

import { platformLabels, platforms } from '../shared/platforms.ts';
import { kubaiMixed } from './kubai-colors.ts';
import { LiveDuration, roomSummary, StatusDot, useRooms } from './live-status.tsx';
import type { Room } from './live-status.tsx';
import { PlatformIcon } from './platform-icon.tsx';
import { rpc } from './rpc.ts';
import { conversationsKey, useWorkspace, workspaceKey } from './workspace-context.ts';

export type Conversation = Awaited<ReturnType<typeof rpc.conversations.list>>[number];

export const liveActionKey = (workspaceId: string) => [...workspaceKey(workspaceId), 'live'];

function useLiveAction(action: 'start' | 'end') {
  const { id: workspaceId } = useWorkspace();
  const client = useQueryClient();
  const mutationKey = liveActionKey(workspaceId);
  const busy = useIsMutating({ mutationKey }) > 0;

  const mutation = useMutation({
    mutationKey: [...mutationKey, action],
    async mutationFn() {
      await rpc.live[action]({ workspaceId });
    },
    onSettled: () => client.invalidateQueries({ queryKey: conversationsKey(workspaceId) }),
  });

  return { mutation, busy };
}

function LiveActionIcon({ busy, active }: { busy: boolean; active: boolean }) {
  if (busy) {
    return <LoaderCircle data-icon="inline-start" className="animate-spin" />;
  }

  return active ? (
    <Square data-icon="inline-start" className="fill-current" />
  ) : (
    <Radio data-icon="inline-start" />
  );
}

/** 一次开播或下播操作覆盖本工作区的所有直播间。 */
export function LiveControl({ conversation }: { conversation: Conversation }) {
  const { data: rooms } = useRooms();
  const startedAt = conversation.liveStartedAt;
  const active = startedAt !== null;
  const { mutation, busy } = useLiveAction(active ? 'end' : 'start');
  const label = active ? '下播' : '开播';

  return (
    <div className="live-control flex items-center gap-2">
      {startedAt && (
        <span className="text-muted-foreground flex items-center gap-1.5 text-xs tabular-nums">
          <span className="status-dot" data-tone="live" aria-hidden="true" />
          <LiveDuration startedAt={startedAt} />
        </span>
      )}
      <Button
        size="xs"
        variant={active ? 'destructive' : 'outline'}
        className="rounded-md"
        disabled={busy || (!active && !rooms?.length)}
        onClick={() => mutation.mutate()}
      >
        <LiveActionIcon busy={busy} active={active} />
        {label}
      </Button>
      {mutation.error && (
        <p
          role="alert"
          className="error bg-popover absolute top-full right-0 z-10 min-w-40 rounded-md p-2"
        >
          {mutation.error.message}
        </p>
      )}
    </div>
  );
}

/** 未开播时可以直接开播，或新建普通会话做准备。 */
export function StartLiveOverlay({
  onPrepare,
  preparing,
  prepareError,
}: {
  onPrepare: () => void;
  preparing: boolean;
  prepareError?: string;
}) {
  const { data: rooms, error, isPending, refetch } = useRooms();
  const { mutation, busy } = useLiveAction('start');
  const actionError = prepareError ?? mutation.error?.message;
  const pending = busy || preparing;

  return (
    <div className="start-live-overlay">
      <div className="start-live-content">
        <BroadcastIcon size={24} color={kubaiMixed.tv} aria-hidden="true" />
        <h2 className="text-lg font-semibold tracking-tight">准备开播</h2>
        {isPending && (
          <p role="status" className="text-muted-foreground text-xs">
            正在读取直播间…
          </p>
        )}
        {rooms && <StartLiveRooms rooms={rooms} />}
        {error && (
          <div className="text-destructive flex flex-wrap items-center justify-center gap-2 text-xs">
            <span role="alert" className="wrap-anywhere">
              {error.message}
            </span>
            <button
              type="button"
              className="underline underline-offset-3"
              onClick={() => void refetch()}
            >
              重试
            </button>
          </div>
        )}
        <div className="mt-2 grid w-full justify-items-center gap-2">
          {actionError && (
            <p role="alert" className="text-destructive max-w-full text-xs wrap-anywhere">
              {actionError}
            </p>
          )}
          <Button
            size="lg"
            className="h-10 w-full max-w-50 rounded-lg"
            disabled={!rooms?.length || pending}
            onClick={() => mutation.mutate()}
          >
            <LiveActionIcon busy={busy} active={false} />
            {busy ? '正在开播…' : '开播'}
          </Button>
          <Button
            variant="link"
            size="sm"
            className="text-muted-foreground text-xs"
            disabled={pending}
            onClick={onPrepare}
          >
            {preparing ? '正在新建会话…' : '在新会话中准备'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function StartLiveRooms({ rooms }: { rooms: Room[] }) {
  const bindingLink = 'hover:text-foreground underline underline-offset-3';

  if (!rooms.length) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-[13px]">
        还没有绑定直播间
        <span aria-hidden="true">·</span>
        <Link to="/settings" search={{ section: 'platforms' }} className={bindingLink}>
          去绑定
        </Link>
      </p>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
      <ul className="start-live-rooms text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[13px]">
        {platforms.map(platform => {
          const room = rooms.find(item => item.platform === platform);

          return (
            <li key={platform} className="flex min-w-0 items-center gap-1.5">
              {room ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      className="inline-flex min-w-0 items-center gap-1.5 rounded-sm"
                      aria-label={roomSummary(room)}
                    >
                      <PlatformIcon platform={platform} size={14} />
                      <span className="max-w-24 truncate tabular-nums">{room.roomId}</span>
                      <StatusDot room={room} />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent sideOffset={6}>{roomSummary(room)}</TooltipContent>
                </Tooltip>
              ) : (
                <Link
                  to="/settings"
                  search={{ section: 'platforms' }}
                  className={`inline-flex items-center gap-1.5 ${bindingLink}`}
                  aria-label={`绑定${platformLabels[platform]}直播间`}
                >
                  <PlatformIcon platform={platform} size={14} />
                  绑定
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </TooltipProvider>
  );
}
