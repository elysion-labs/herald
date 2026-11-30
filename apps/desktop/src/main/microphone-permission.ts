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

  contents.session.setPermissionCheckHandler(
    (requester, permission, _origin, details) =>
      permission === 'media' && details.mediaType === 'audio' && isRenderer(requester, details),
  );
  contents.session.setPermissionRequestHandler((requester, permission, callback, details) => {
    callback(
      permission === 'media' &&
        'mediaTypes' in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio' &&
        isRenderer(requester, details),
    );
  });
}
