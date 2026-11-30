import Info from 'kubai-icons-react/icons/info';
import { ChevronDown, ExternalLink, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import type { DesktopRelease } from '../main/releases.ts';
import { desktopName, desktopVersion } from '../shared/version.ts';
import { completeChangelog, currentChangelog } from './changelog.ts';
import { kubaiMixed } from './kubai-colors.ts';
import { ReleaseNotes, releaseDialogClassName } from './release-notes.tsx';
import { rpc } from './rpc.ts';
import { VersionToast } from './version-toast.tsx';
import type { VersionNotice } from './version-toast.tsx';

const changelogUrl = `https://github.com/elysion-labs/herald/blob/v${desktopVersion}/apps/desktop/CHANGELOG.md`;

interface NotesBodyProps {
  content?: string;
  baseUrl: string;
  emptyMessage: string;
  onError: (message: string) => void;
}

function NotesBody({ content, baseUrl, emptyMessage, onError }: NotesBodyProps) {
  return (
    <div className="release-notes-scroll" role="region" aria-label="更新说明" tabIndex={0}>
      {content?.trim() ? (
        <ReleaseNotes content={content} baseUrl={baseUrl} onError={onError} />
      ) : (
        <p className="text-muted-foreground">{emptyMessage}</p>
      )}
    </div>
  );
}

function VersionDetails({
  checking,
  onCheck,
  onError,
}: {
  checking: boolean;
  onCheck: () => void;
  onError: NotesBodyProps['onError'];
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <>
      <NotesBody
        key={String(expanded)}
        content={expanded ? completeChangelog : currentChangelog}
        baseUrl={changelogUrl}
        emptyMessage="当前版本暂无更新日志。"
        onError={onError}
      />
      <DialogFooter className="sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown className={expanded ? 'rotate-180' : undefined} />
          {expanded ? '收起完整更新日志' : '查看完整更新日志'}
        </Button>
        <Button type="button" variant="outline" disabled={checking} onClick={onCheck}>
          <RefreshCw className={checking ? 'motion-safe:animate-spin' : undefined} />
          {checking ? '正在检查…' : '检查更新'}
        </Button>
      </DialogFooter>
    </>
  );
}

export function VersionInfoTrigger() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DialogTrigger asChild>
          <button type="button" className="rail-link text-muted-foreground" aria-label="版本信息">
            <Info size={21} color={kubaiMixed.info} trigger="parent" aria-hidden="true" />
          </button>
        </DialogTrigger>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        版本信息 · {desktopVersion}
      </TooltipContent>
    </Tooltip>
  );
}

function UpdateActions({
  release,
  onDismiss,
  onError,
}: {
  release: DesktopRelease;
  onDismiss: () => void;
  onError: (message: string) => void;
}) {
  const [applying, setApplying] = useState(false);

  async function apply(action: 'download' | 'skip') {
    setApplying(true);

    try {
      if (action === 'download') {
        await rpc.app.openExternal(release.url);
      } else {
        await rpc.updates.skip(release.version);
      }

      onDismiss();
    } catch {
      onError(action === 'download' ? '无法打开下载页面，请重试。' : '无法保存跳过设置，请重试。');
    } finally {
      setApplying(false);
    }
  }

  return (
    <DialogFooter>
      <Button type="button" variant="ghost" disabled={applying} onClick={() => void apply('skip')}>
        跳过此版本
      </Button>
      <Button type="button" variant="outline" disabled={applying} onClick={onDismiss}>
        稍后
      </Button>
      <Button type="button" disabled={applying} onClick={() => void apply('download')}>
        <ExternalLink />
        前往下载
      </Button>
    </DialogFooter>
  );
}

export function VersionInfo({ children }: { children: ReactNode }) {
  const [versionOpen, setVersionOpen] = useState(false);
  const [notice, setNotice] = useState<VersionNotice>();
  const [checking, setChecking] = useState(false);
  const [startupRelease, setStartupRelease] = useState<DesktopRelease>();
  const [manualRelease, setManualRelease] = useState<DesktopRelease>();
  const hasManualResult = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const release = manualRelease ?? (versionOpen ? undefined : startupRelease);

  useEffect(() => {
    let active = true;

    void rpc.updates
      .startup()
      .then(result => {
        if (active && !hasManualResult.current && result.status === 'available') {
          setStartupRelease(result.release);
        }
      })
      .catch((error: unknown) => console.warn('读取启动更新检查结果失败', error));

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (release || versionOpen) {
      title.current?.focus({ preventScroll: true });
    }
  }, [release, versionOpen]);

  function showError(message: string) {
    setNotice({ message, tone: 'error' });
  }

  async function checkForUpdates() {
    setNotice(undefined);
    setChecking(true);

    try {
      const result = await rpc.updates.check();

      if (result.status === 'failed') {
        showError('检查更新失败，请稍后重试。');

        return;
      }

      hasManualResult.current = true;
      setStartupRelease(undefined);

      if (result.status === 'available') {
        setManualRelease(result.release);
      } else {
        const message =
          result.status === 'skipped' ? `已跳过版本 ${result.version}` : '已是最新版本';

        setNotice({ message, tone: 'info' });
      }
    } catch {
      showError('检查更新失败，请稍后重试。');
    } finally {
      setChecking(false);
    }
  }

  function dismissUpdate() {
    setManualRelease(undefined);
    setStartupRelease(undefined);
    setNotice(undefined);
  }

  return (
    <>
      <Dialog
        open={versionOpen || Boolean(release)}
        onOpenChange={open => {
          if (open) {
            setVersionOpen(true);
          } else if (release) {
            dismissUpdate();
          } else {
            setVersionOpen(false);
          }
        }}
      >
        {children}
        <DialogContent
          className={releaseDialogClassName}
          onOpenAutoFocus={event => {
            event.preventDefault();
            title.current?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader className="pr-8">
            <DialogTitle ref={title} tabIndex={-1} className="text-xl/6 font-semibold outline-none">
              {release ? `发现新版本 ${release.version}` : desktopName}
            </DialogTitle>
            <DialogDescription>当前版本 {desktopVersion}</DialogDescription>
          </DialogHeader>
          {release ? (
            <>
              <NotesBody
                key={release.version}
                content={release.notes}
                baseUrl={release.url}
                emptyMessage="此版本暂无发布说明。"
                onError={showError}
              />
              <UpdateActions release={release} onDismiss={dismissUpdate} onError={showError} />
            </>
          ) : (
            <VersionDetails
              checking={checking}
              onCheck={() => void checkForUpdates()}
              onError={showError}
            />
          )}
        </DialogContent>
      </Dialog>
      <VersionToast notice={notice} onClose={() => setNotice(undefined)} />
    </>
  );
}
