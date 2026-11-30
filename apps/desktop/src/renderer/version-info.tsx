import { ChevronDown, Info } from 'lucide-react';
import { useState } from 'react';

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

import { desktopName, desktopVersion } from '../shared/version.ts';
import { completeChangelog, currentChangelog } from './changelog.ts';
import { ReleaseNotes, releaseDialogClassName } from './release-notes.tsx';
import { VersionToast } from './version-toast.tsx';
import type { VersionNotice } from './version-toast.tsx';

const changelogUrl = `https://github.com/elysion-labs/herald/blob/v${desktopVersion}/apps/desktop/CHANGELOG.md`;

export function VersionInfo() {
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState<VersionNotice>();

  return (
    <>
      <Dialog
        onOpenChange={open => {
          if (open) {
            setExpanded(false);
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <button
                type="button"
                className="rail-link text-muted-foreground"
                aria-label="版本信息"
              >
                <Info className="size-[18px]" />
              </button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            版本信息 · {desktopVersion}
          </TooltipContent>
        </Tooltip>
        <DialogContent className={releaseDialogClassName}>
          <DialogHeader className="pr-8">
            <DialogTitle>{desktopName}</DialogTitle>
            <DialogDescription>当前版本 {desktopVersion}</DialogDescription>
          </DialogHeader>
          <div
            key={String(expanded)}
            className="min-w-0 overflow-y-auto overscroll-contain border-y py-4"
          >
            {expanded || currentChangelog ? (
              <ReleaseNotes
                content={expanded ? completeChangelog : (currentChangelog ?? '')}
                baseUrl={changelogUrl}
                onError={message => setNotice({ message, tone: 'error' })}
              />
            ) : (
              <p className="text-muted-foreground">当前版本暂无更新日志。</p>
            )}
          </div>
          <DialogFooter className="sm:justify-start">
            <Button
              type="button"
              variant="ghost"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <ChevronDown className={expanded ? 'rotate-180' : undefined} />
              {expanded ? '收起完整更新日志' : '查看完整更新日志'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <VersionToast notice={notice} onClose={() => setNotice(undefined)} />
    </>
  );
}
