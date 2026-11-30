import type { LivePlatform } from '@herald/live';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogIn, LogOut, RotateCw } from 'lucide-react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

import { platformLabels, platforms } from '../shared/platforms.ts';
import { roomsKey } from './live-status.tsx';
import { PlatformIcon } from './platform-icon.tsx';
import { RoomBinding } from './room-binding.tsx';
import { rpc } from './rpc.ts';
import { useWorkspace } from './workspace-context.ts';

export const platformAccountQuery = (workspaceId: string, platform: LivePlatform) =>
  queryOptions({
    queryKey: ['platform-account', workspaceId, platform] as const,
    queryFn: ({ signal }) => rpc.platforms.account({ workspaceId, platform }, { signal }),
  });
type OpenLogin = (platform: LivePlatform, trigger: HTMLButtonElement) => void;
type Account = Awaited<ReturnType<typeof rpc.platforms.account>>;

export function PlatformSettings({ openLogin }: { openLogin: OpenLogin }) {
  return (
    <div className="grid gap-4">
      {platforms.map(platform => (
        <Card key={platform}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2.5">
              <Avatar>
                <AvatarFallback>
                  <PlatformIcon platform={platform} size={20} />
                </AvatarFallback>
              </Avatar>
              {platformLabels[platform]}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <PlatformAccount platform={platform} openLogin={openLogin} />
            <Separator />
            <RoomBinding platform={platform} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function PlatformAccount({
  platform,
  openLogin,
}: {
  platform: LivePlatform;
  openLogin: OpenLogin;
}) {
  const { id: workspaceId } = useWorkspace();
  const client = useQueryClient();
  const input = { workspaceId, platform };
  const options = platformAccountQuery(workspaceId, platform);
  const { queryKey } = options;

  const query = useQuery({
    ...options,
    refetchInterval: 30000,
  });

  const signOut = useMutation({
    mutationFn: () => rpc.platforms.signOut(input),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: async () => {
      client.setQueryData<Account>(queryKey, { status: 'signed-out' });
      await client.invalidateQueries({ queryKey: roomsKey(workspaceId) });
    },
  });

  const account = query.data;
  const signedIn = account?.status === 'signed-in';
  const unavailable = query.isError || account?.status === 'unavailable';
  const label = platformLabels[platform];
  const detail = accountDetail(account, unavailable);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <p className="text-sm font-medium">平台账号</p>
          <p className="text-muted-foreground truncate text-xs" title={detail} aria-live="polite">
            {detail}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`刷新${label}账号`}
          disabled={query.isFetching || signOut.isPending}
          onClick={() => {
            void query.refetch();
          }}
        >
          <RotateCw />
        </Button>
        {(signedIn || unavailable) && (
          <Button
            variant="outline"
            size="sm"
            disabled={signOut.isPending}
            onClick={() => signOut.mutate()}
          >
            <LogOut data-icon="inline-start" />
            {signOut.isPending ? '正在退出…' : '退出登录'}
          </Button>
        )}
        {!signedIn && (
          <Button
            size="sm"
            disabled={query.isPending || signOut.isPending}
            onClick={event => {
              signOut.reset();
              openLogin(platform, event.currentTarget);
            }}
          >
            <LogIn data-icon="inline-start" />
            登录
          </Button>
        )}
      </div>
      {signOut.isError && (
        <p role="alert" className="text-destructive text-xs">
          {signOut.error.message}
        </p>
      )}
    </div>
  );
}

function accountDetail(account: Account | undefined, unavailable: boolean) {
  if (account?.status === 'signed-in') {
    return (
      [account.name, account.id && `UID ${account.id}`].filter(Boolean).join(' · ') || '已登录'
    );
  }

  if (account?.status === 'signed-out') {
    return '未登录';
  }

  return unavailable ? '暂时无法验证账号' : '正在检查登录状态…';
}
