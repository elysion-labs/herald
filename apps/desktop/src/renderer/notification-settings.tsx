import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Volume2 } from 'lucide-react';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { notificationSettings } from '../shared/notification-settings.ts';
import type { NotificationSettings } from '../shared/notification-settings.ts';
import { playNotificationSound, shouldPlayNotificationSound } from './notify-sound.ts';
import { rpc } from './rpc.ts';
import { keepSubscribed } from './subscription.ts';

const notificationSettingsQuery = queryOptions({
  queryKey: ['notification-settings'],
  queryFn: ({ signal }) => rpc.settings.notifications(undefined, { signal }),
});

const soundLabels = {
  off: '关闭',
  live: '仅直播提醒（默认）',
  all: '所有 Agent 回复结束',
};

export function NotificationSoundListener() {
  const client = useQueryClient();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void keepSubscribed({
      signal,
      async run(subscribed) {
        const stream = await rpc.conversations.watchRunEnds(undefined, { signal });
        subscribed();

        for await (const event of stream) {
          const settings = await client.query({
            ...notificationSettingsQuery,
            staleTime: 'static',
          });

          if (!signal.aborted && shouldPlayNotificationSound(settings.sound, event)) {
            playNotificationSound();
          }
        }
      },
      onConnected() {},
      onDisconnected: error => console.warn('提示音订阅断开', error),
    });

    return () => controller.abort();
  }, [client]);

  return null;
}

export function NotificationSettingsPanel() {
  const client = useQueryClient();
  const { data, error } = useQuery(notificationSettingsQuery);

  const save = useMutation({
    mutationFn: (input: NotificationSettings) => rpc.settings.saveNotifications(input),
    onSuccess: saved => client.setQueryData(notificationSettingsQuery.queryKey, saved),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>提示音</CardTitle>
        <CardDescription>此设置适用于所有工作区。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {data ? (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="notification-sound">播放时机</FieldLabel>
              <FieldDescription>
                仅直播提醒：礼物答谢、观众欢迎、进场分析、冷场和开播话题送达时播放
              </FieldDescription>
            </FieldContent>
            <div className="flex shrink-0 items-center gap-2">
              <Select
                value={data.sound}
                disabled={save.isPending}
                onValueChange={value => {
                  const sound = notificationSettings.shape.sound.options.find(
                    mode => mode === value,
                  );

                  if (sound) {
                    save.mutate({ sound });
                  }
                }}
              >
                <SelectTrigger id="notification-sound">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  <SelectGroup>
                    {notificationSettings.shape.sound.options.map(mode => (
                      <SelectItem key={mode} value={mode}>
                        {soundLabels[mode]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="试听提示音"
                title="试听"
                onClick={playNotificationSound}
              >
                <Volume2 aria-hidden="true" />
              </Button>
            </div>
          </Field>
        ) : (
          <p role={error ? 'alert' : 'status'} className="text-muted-foreground text-sm">
            {error?.message ?? '正在加载…'}
          </p>
        )}
        {save.error && (
          <p role="alert" className="text-destructive text-sm">
            {save.error.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
