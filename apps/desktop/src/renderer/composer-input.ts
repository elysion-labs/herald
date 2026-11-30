export function composerIntent(text: string, hasAttachments: boolean) {
  const message = text.trim();

  if (hasAttachments) {
    return 'send';
  }

  if (message === '/compact') {
    return 'compact';
  }

  return message ? 'send' : undefined;
}
