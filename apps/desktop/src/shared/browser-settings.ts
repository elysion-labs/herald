import { z } from 'zod';

export const browserSettings = z.object({
  /** 内置浏览器是否静音；默认静音，避免网页里的视频声音混进直播。 */
  muted: z.boolean(),
});

export type BrowserSettings = z.infer<typeof browserSettings>;

export const defaultBrowserSettings: BrowserSettings = { muted: true };
