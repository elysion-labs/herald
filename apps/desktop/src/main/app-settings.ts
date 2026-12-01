import { join } from 'node:path';

import { defaultSystemPrompt } from '@herald/agent';
import { eq } from 'drizzle-orm';
import { shell } from 'electron';
import { z } from 'zod';

import { agentSettings, defaultAgentSettings } from '../shared/agent-settings.ts';
import type { AgentSettings } from '../shared/agent-settings.ts';
import { browserSettings, defaultBrowserSettings } from '../shared/browser-settings.ts';
import type { BrowserSettings } from '../shared/browser-settings.ts';
import {
  defaultNotificationSettings,
  notificationSettings,
} from '../shared/notification-settings.ts';
import type { NotificationSettings } from '../shared/notification-settings.ts';
import { defaultVoiceSettings, voiceSettings } from '../shared/voice-settings.ts';
import type { VoiceSettings } from '../shared/voice-settings.ts';
import { defaultWindowSettings, windowSettings } from '../shared/window-settings.ts';
import type { WindowSettings } from '../shared/window-settings.ts';
import { schema } from './db/index.ts';
import type { Database } from './db/index.ts';

const updateSettings = z.object({ skippedVersions: z.array(z.string()) });

export const themeSource = z.enum(['system', 'light', 'dark']);
const appearanceSettings = z.object({ theme: themeSource });

export function openAppSettings(db: Database, directory: string) {
  const { appSettings } = schema;
  const agentDir = join(directory, 'agent');

  /** 一组设置对应一行键值；读取失败或缺失时回退默认值。 */
  function entry<T extends object>(key: string, shape: z.ZodType<T>, fallback: T) {
    return {
      read(): T {
        const row = db.select().from(appSettings).where(eq(appSettings.key, key)).get();
        const parsed = shape.safeParse(row?.value);

        return parsed.success ? parsed.data : fallback;
      },
      save(input: Partial<T>): T {
        const value = shape.parse({ ...this.read(), ...input });

        db.insert(appSettings)
          .values({ key, value })
          .onConflictDoUpdate({ target: appSettings.key, set: { value } })
          .run();

        return value;
      },
    };
  }

  const agent = entry<AgentSettings>('agent', agentSettings, defaultAgentSettings);
  const notifications = entry('notifications', notificationSettings, defaultNotificationSettings);
  const window = entry('window', windowSettings, defaultWindowSettings);
  const browser = entry('browser', browserSettings, defaultBrowserSettings);

  const appearance = entry<z.infer<typeof appearanceSettings>>('appearance', appearanceSettings, {
    theme: 'system',
  });

  const updates = entry('updates', updateSettings, {
    skippedVersions: [],
  });

  const voice = entry(
    'voice',
    voiceSettings.extend({
      silenceMs: voiceSettings.shape.silenceMs.default(defaultVoiceSettings.silenceMs),
      downloadSource: voiceSettings.shape.downloadSource.default(
        defaultVoiceSettings.downloadSource,
      ),
    }),
    defaultVoiceSettings,
  );

  return {
    theme: () => appearance.read().theme,
    saveTheme: (theme: z.infer<typeof themeSource>) => appearance.save({ theme }).theme,
    browser: () => browser.read(),
    saveBrowser: (input: Partial<BrowserSettings>) => browser.save(input),
    window: () => window.read(),
    saveWindow: (input: Partial<WindowSettings>) => window.save(input),
    voice: () => voice.read(),
    saveVoice: (input: Partial<VoiceSettings>) => voice.save(input),
    notifications: () => notifications.read(),
    saveNotifications: (input: Partial<NotificationSettings>) => notifications.save(input),
    agent: () => agent.read(),
    /** 设置页展示用：当前配置、默认提示词与 pi 资源目录。 */
    agentState: () => ({ ...agent.read(), defaultSystemPrompt, agentDir }),
    saveAgent: (input: Partial<AgentSettings>) => agent.save(input),
    openAgentDir: () => shell.openPath(agentDir),
    skippedVersions: () => updates.read().skippedVersions,
    skipVersion(this: void, version: string) {
      const { skippedVersions } = updates.read();

      if (!skippedVersions.includes(version)) {
        updates.save({ skippedVersions: [...skippedVersions, version] });
      }
    },
  };
}
