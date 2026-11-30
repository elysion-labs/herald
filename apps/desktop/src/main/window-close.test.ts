import { describe, expect, it } from 'vite-plus/test';

import { defaultWindowSettings } from '../shared/window-settings.ts';
import { windowCloseAction } from './window-close.ts';

describe('窗口关闭行为', () => {
  it('默认提示关闭后进入托盘', () => {
    expect(windowCloseAction(defaultWindowSettings)).toBe('remind');
  });

  it('关闭提醒后直接隐藏窗口', () => {
    expect(windowCloseAction({ ...defaultWindowSettings, remindOnClose: false })).toBe('hide');
  });

  it('关闭托盘功能后退出应用', () => {
    expect(windowCloseAction({ closeToTray: false, remindOnClose: false })).toBe('quit');
  });
});
