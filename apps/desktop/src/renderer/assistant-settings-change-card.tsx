import { assistantSettingFields } from '@herald/live-assistant/settings';
import type { AssistantSettingsChangeResult } from '@herald/live-assistant/settings';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import { AssistantSettingChanges } from './assistant-setting-changes.tsx';
import { rpc } from './rpc.ts';
import { assistantSettingsKey, useWorkspace, workspaceKey } from './workspace-context.ts';

export function AssistantSettingsChangeCard({ change }: { change: AssistantSettingsChangeResult }) {
  const { id: workspaceId } = useWorkspace();
  const client = useQueryClient();
  const input = { workspaceId, changeId: change.changeId };
  const queryKey = [...workspaceKey(workspaceId), 'assistant-settings-change', change.changeId];

  const status = useQuery({
    queryKey,
    queryFn: ({ signal }) => rpc.assistant.settingsChangeStatus(input, { signal }),
  });

  const undo = useMutation({
    mutationFn: () => rpc.assistant.undoSettingsChange(input),
    async onSuccess({ undone }) {
      client.setQueryData(queryKey, { undone });
      await client.invalidateQueries({ queryKey: assistantSettingsKey(workspaceId) });
    },
  });

  const undone = status.data?.undone;
  const error = undo.error ?? status.error;
  const overwritten = undo.data?.overwritten.map(field => assistantSettingFields[field].label);

  return (
    <Card size="sm" className="w-full gap-2 border shadow-none ring-0">
      <CardHeader className="items-center">
        <CardTitle className="text-sm">直播助手设置已更新</CardTitle>
        <CardAction className="self-center">
          {undone ? (
            <span className="text-muted-foreground text-xs" role="status">
              已撤销
            </span>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!status.data || undo.isPending}
              onClick={() => undo.mutate()}
            >
              <Undo2 aria-hidden="true" />
              {undo.isPending ? '正在撤销…' : '撤销'}
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent>
        <AssistantSettingChanges changes={change.changes} />
        {Boolean(overwritten?.length) && (
          <p role="status" className="text-muted-foreground text-xs">
            {overwritten?.join('、')}在这次修改后又被改过，现已恢复到这次修改前的值。
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
