import type { WebContents } from 'electron';

export function allowMicrophone(contents: WebContents, rendererUrl: string) {
  const target = new URL(rendererUrl);

  const isRenderer = (
    requester: WebContents | null,
    details: {
      isMainFrame: boolean;
      requestingUrl?: string;
    },
  ) => {
    if (requester !== contents || !details.isMainFrame || !details.requestingUrl) {
      return false;
    }

    const url = URL.parse(details.requestingUrl);

    return (
      url?.origin === target.origin &&
      url.protocol === target.protocol &&
      (url.protocol !== 'file:' || url.pathname === target.pathname)
    );
  };

  // 只放行应用页面的麦克风和写剪贴板（复制按钮）；其他权限一律拒绝。
  contents.session.setPermissionCheckHandler(
    (requester, permission, _origin, details) =>
      ((permission === 'media' && details.mediaType === 'audio') ||
        permission === 'clipboard-sanitized-write') &&
      isRenderer(requester, details),
  );
  contents.session.setPermissionRequestHandler((requester, permission, callback, details) => {
    const audio =
      permission === 'media' &&
      'mediaTypes' in details &&
      details.mediaTypes?.length === 1 &&
      details.mediaTypes[0] === 'audio';

    callback(
      (audio || permission === 'clipboard-sanitized-write') && isRenderer(requester, details),
    );
  });
}
