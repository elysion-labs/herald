import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';

import type { WindowSettings } from '../shared/window-settings.ts';
import { rpc } from './rpc.ts';

const windowSettingsQuery = queryOptions({
  queryKey: ['window-settings'],
  queryFn: ({ signal }) => rpc.settings.window(undefined, { signal }),
});

export function WindowSettingsPanel() {
  const client = useQueryClient();
  const { data, error } = useQuery(windowSettingsQuery);

  const save = useMutation({
    mutationFn: (input: Partial<WindowSettings>) => rpc.settings.saveWindow(input),
    onSuccess: saved => client.setQueryData(windowSettingsQuery.queryKey, saved),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>窗口</CardTitle>
        <CardDescription>管理关闭 Herald 窗口时的行为。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data ? (
          <>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="close-to-tray">关闭窗口时最小化到托盘</FieldLabel>
                <FieldDescription id="close-to-tray-description">
                  隐藏窗口后，直播弹幕、助手和语音转写继续运行。关闭此选项后，关闭窗口会退出
                  Herald。
                </FieldDescription>
              </FieldContent>
              <Switch
                id="close-to-tray"
                aria-describedby="close-to-tray-description"
                checked={data.closeToTray}
                disabled={save.isPending}
                onCheckedChange={closeToTray => save.mutate({ closeToTray })}
              />
            </Field>
            {data.closeToTray && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={save.isPending}
                  onClick={() => save.mutate({ remindOnClose: true })}
                >
                  <RotateCcw aria-hidden="true" />
                  恢复关闭提醒
                </Button>
                {save.isSuccess && save.variables.remindOnClose && (
                  <p role="status" className="text-muted-foreground text-sm">
                    已恢复关闭提醒。
                  </p>
                )}
              </div>
            )}
          </>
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
