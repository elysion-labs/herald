import { z } from 'zod';

export const windowSettings = z.object({
  closeToTray: z.boolean(),
  remindOnClose: z.boolean(),
});

export type WindowSettings = z.infer<typeof windowSettings>;

export const defaultWindowSettings: WindowSettings = {
  closeToTray: true,
  remindOnClose: true,
};
