import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { LoaderCircle, Radio, Square } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { LiveDuration, useRooms } from './live-status.tsx';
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
        type="button"
        size="sm"
        className={
          active
            ? 'rounded-md bg-red-700 text-white hover:bg-red-800 dark:bg-red-600 dark:hover:bg-red-700'
            : 'rounded-md'
        }
        disabled={busy || (!active && !rooms?.length)}
        onClick={() => mutation.mutate()}
      >
        <LiveActionIcon busy={busy} active={active} />
        {label}
      </Button>
      {!active && rooms?.length === 0 && (
        <Link
          to="/settings"
          search={{ section: 'platforms' }}
          className="text-muted-foreground text-xs hover:underline"
        >
          绑定直播间
        </Link>
      )}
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
