import { z } from 'zod';

export const notificationSettings = z.object({
  sound: z.enum(['off', 'live', 'all']),
});

export type NotificationSettings = z.infer<typeof notificationSettings>;

export const defaultNotificationSettings: NotificationSettings = { sound: 'live' };
