import MarkdownRender from 'markstream-react';
import type { MouseEvent } from 'react';

import 'markstream-react/index.css';

import { rpc } from './rpc.ts';

export const releaseDialogClassName =
  'max-h-[calc(100dvh-4rem)] min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-4 sm:max-w-2xl';

const releaseCodeOptions = { fontSize: 13, lineHeight: 21, padding: 10, disableLineNumbers: true };

export function ReleaseNotes({
  content,
  baseUrl,
  onError,
}: {
  content: string;
  baseUrl: string;
  onError: (message: string) => void;
}) {
  function openLink(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element) || (event.button !== 0 && event.button !== 1)) {
      return;
    }

    const href = event.target.closest('a[href]')?.getAttribute('href');

    if (!href) {
      return;
    }

    event.preventDefault();
    const url = URL.parse(href, baseUrl);

    if (!url || !/^https?:$/.test(url.protocol)) {
      onError('无法打开此链接。');

      return;
    }

    void rpc.app.openExternal(url.href).catch(() => onError('无法打开链接，请重试。'));
  }

  return (
    <div
      className="chat-markdown release-notes min-w-0"
      onClickCapture={openLink}
      onAuxClickCapture={openLink}
    >
      <MarkdownRender
        content={content}
        final
        fade={false}
        renderCodeBlocksAsPre
        codeBlockOptions={releaseCodeOptions}
        showTooltips={false}
        isDark={document.documentElement.classList.contains('dark')}
      />
    </div>
  );
}
