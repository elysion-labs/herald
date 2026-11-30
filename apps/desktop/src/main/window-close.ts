import type { WindowSettings } from '../shared/window-settings.ts';

export function windowCloseAction(settings: WindowSettings) {
  if (!settings.closeToTray) {
    return 'quit';
  }

  return settings.remindOnClose ? 'remind' : 'hide';
}
