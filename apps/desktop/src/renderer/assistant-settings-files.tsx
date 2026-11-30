import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { AssistantSettingChanges } from './assistant-setting-changes.tsx';
import { rpc } from './rpc.ts';
import { assistantSettingsKey, useWorkspace } from './workspace-context.ts';

type ImportPreview = NonNullable<Awaited<ReturnType<typeof rpc.assistant.previewSettingsImport>>>;

export function AssistantSettingsFiles({ saving }: { saving: boolean }) {
  const { id: workspaceId, name } = useWorkspace();
  const client = useQueryClient();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function clearStatus() {
    setNotice('');
    setError('');
  }

  const read = useMutation({
    mutationFn: () => rpc.assistant.previewSettingsImport({ workspaceId }),
    onMutate: clearStatus,
    onSuccess: setPreview,
    onError: error => setError(error.message),
  });

  const saveFile = useMutation({
    mutationFn: () => rpc.assistant.exportSettings({ workspaceId }),
    onMutate: clearStatus,
    onSuccess: saved => {
      if (saved) {
        setNotice('已导出直播助手设置');
      }
    },
    onError: error => setError(error.message),
  });

  const apply = useMutation({
    mutationFn: ({ current, settings }: ImportPreview) =>
      rpc.assistant.applySettingsImport({ workspaceId, current, settings }),
    onMutate: clearStatus,
    async onSuccess() {
      setPreview(null);
      setNotice('已导入直播助手设置');
      await client.invalidateQueries({ queryKey: assistantSettingsKey(workspaceId) });
    },
    onError: error => setError(error.message),
  });

  const busy = saving || read.isPending || saveFile.isPending || apply.isPending;

  function closePreview() {
    setPreview(null);
    clearStatus();
  }

  return (
    <>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => read.mutate()}
        >
          <Upload aria-hidden="true" />
          导入
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => saveFile.mutate()}
        >
          <Download aria-hidden="true" />
          导出
        </Button>
      </div>
      {!preview && (error || notice) && (
        <p
          role={error ? 'alert' : 'status'}
          className={
            error
              ? 'text-destructive max-w-56 text-right text-sm'
              : 'text-muted-foreground text-right text-sm'
          }
        >
          {error || notice}
        </p>
      )}
      {preview && (
        <ImportDialog
          name={name}
          preview={preview}
          busy={busy}
          applying={apply.isPending}
          error={error}
          close={closePreview}
          confirm={() => apply.mutate(preview)}
        />
      )}
    </>
  );
}

function ImportDialog({
  name,
  preview,
  busy,
  applying,
  error,
  close,
  confirm,
}: {
  name: string;
  preview: ImportPreview;
  busy: boolean;
  applying: boolean;
  error: string;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !applying) {
          close();
        }
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>导入直播助手设置</DialogTitle>
          <DialogDescription>工作区「{name}」的设置将按下列差异更新。</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto">
          {preview.changes.length ? (
            <AssistantSettingChanges changes={preview.changes} />
          ) : (
            <p className="text-muted-foreground">文件与当前设置一致。</p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={applying} onClick={close}>
            {preview.changes.length ? '取消' : '关闭'}
          </Button>
          {preview.changes.length > 0 && (
            <Button type="button" disabled={busy} onClick={confirm}>
              {applying ? '正在导入…' : '确认导入'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
