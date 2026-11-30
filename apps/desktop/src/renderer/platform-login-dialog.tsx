import type { LivePlatform } from '@herald/live';
import { LoaderCircle } from 'lucide-react';
import { createElement, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { platformLabels, platformLogin, workspacePartition } from '../shared/platforms.ts';
import { dialogOrigin } from './dialog-origin.ts';

export function PlatformLoginDialog({
  workspaceId,
  platform,
  open,
  trigger,
  onClose,
  onExited,
}: {
  workspaceId: string;
  platform: LivePlatform;
  open: boolean;
  trigger: HTMLButtonElement;
  onClose: (confirmed: boolean) => void;
  onExited: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (open) {
      return;
    }

    const exit = window.setTimeout(onExited, 260);

    return () => window.clearTimeout(exit);
  }, [onExited, open]);

  return (
    <Dialog
      open={open}
      onOpenChange={open => {
        if (!open) {
          onClose(confirmed);
        }
      }}
    >
      <DialogContent
        className={
          confirmed
            ? 'login-dialog grid h-[min(78dvh,760px)] w-[min(90vw,1000px)] max-w-none grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-none'
            : 'login-dialog'
        }
        style={dialogOrigin(trigger)}
        onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.focus({ preventScroll: true });
          onExited();
        }}
      >
        <DialogHeader>
          <DialogTitle>登录{platformLabels[platform]}</DialogTitle>
          <DialogDescription>
            {confirmed
              ? '请在官方页面完成登录，完成后可以关闭此窗口。'
              : 'Herald 将打开平台的官方登录页。登录后，Herald 会在本机读取和保存该平台的 Cookie，用于连接直播间弹幕和查询观众主页等功能。内置浏览器和助手的网页浏览也会使用这个登录状态。'}
          </DialogDescription>
        </DialogHeader>
        {confirmed ? (
          open && <PlatformLoginView workspaceId={workspaceId} platform={platform} />
        ) : (
          <>
            <p className="text-muted-foreground text-sm">
              Cookie 仅保存在本机的当前工作区，Herald
              不会将其上传到第三方。你可以随时退出登录以清除这些数据。
            </p>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">取消</Button>
              </DialogClose>
              <Button onClick={() => setConfirmed(true)}>继续登录</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PlatformLoginView({
  workspaceId,
  platform,
}: {
  workspaceId: string;
  platform: LivePlatform;
}) {
  const view = useRef<Electron.WebviewTag>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useLayoutEffect(() => {
    const node = view.current;

    if (!node) {
      return;
    }

    const timeout = window.setTimeout(() => setStatus('error'), 15000);

    const ready = () => {
      clearTimeout(timeout);
      setStatus('ready');
    };

    const failed = (event: Electron.DidFailLoadEvent) => {
      if (event.isMainFrame && event.errorCode !== -3) {
        clearTimeout(timeout);
        setStatus('error');
      }
    };

    node.addEventListener('did-finish-load', ready);
    node.addEventListener('did-fail-load', failed);

    return () => {
      clearTimeout(timeout);
      node.removeEventListener('did-finish-load', ready);
      node.removeEventListener('did-fail-load', failed);
    };
  }, [attempt]);

  return (
    <div className="login-webview-frame" data-platform={platform}>
      {createElement('webview', {
        key: attempt,
        ref: view,
        className: 'login-webview',
        src: platformLogin[platform].url,
        partition: workspacePartition(workspaceId),
      })}
      {status !== 'ready' && (
        <div className="bg-popover text-muted-foreground absolute inset-0 grid place-content-center justify-items-center gap-2 text-sm">
          {status === 'loading' ? (
            <p role="status" className="flex items-center gap-2">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              正在打开官方登录页…
            </p>
          ) : (
            <>
              <p role="alert">无法打开官方登录页，请检查网络连接。</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStatus('loading');
                  setAttempt(current => current + 1);
                }}
              >
                重新加载
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
