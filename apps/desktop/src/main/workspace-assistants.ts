import { createBrowserAgentTools } from '@herald/browser-tool';
import { createLiveAssistant } from '@herald/live-assistant';

import type { WorkspaceBrowser } from './browser.ts';
import { createLiveSessions } from './live-sessions.ts';
import type { openWorkspace } from './workspace.ts';

type Workspace = ReturnType<typeof openWorkspace>;
type ReplyTurns = Parameters<Parameters<Workspace['remind']>[3]>[0];

export async function withBrowserTools<T>(
  browser: WorkspaceBrowser,
  run: (tools: ReturnType<typeof createBrowserAgentTools>) => Promise<T>,
) {
  // 每次运行持有独立的默认标签页，并行会话不会读写彼此打开的网页。
  const view = browser.agent();

  try {
    return await run(createBrowserAgentTools({ webContents: view.webContents }));
  } finally {
    view.release();
  }
}

export function createWorkspaceAssistant(workspace: Workspace, browser: () => WorkspaceBrowser) {
  const assistant = createLiveAssistant({
    activeConversation() {
      const current = workspace.assistantConversation();

      return current?.liveStartedAt && !live.isEnding() ? current.id : undefined;
    },
    voiceConversation: () => (live.isEnding() ? undefined : workspace.assistantConversation()?.id),
    platforms: workspace.rooms.boundPlatforms,
    isRunning: workspace.isRunning,
    remind: (id, trigger, publish: (turns: ReplyTurns) => void) =>
      withBrowserTools(browser(), tools => workspace.remind(id, trigger, tools, publish)),
    settings: workspace.getAssistantSettings,
    viewerFacts: (platform, viewerId) => workspace.memory.viewerFacts(platform, viewerId),
    roomConnected: () =>
      workspace.rooms
        .boundPlatforms()
        .some(platform => workspace.rooms.status(platform)?.state === 'connected'),
    onMessage: listener => workspace.rooms.onMessage(listener),
    onActivity: listener => workspace.rooms.onActivity(listener),
    viewerSeenBefore: (platform, viewerId) => {
      const before = workspace.assistantConversation()?.liveStartedAt ?? Date.now();

      return workspace.danmaku.hasViewer(platform, viewerId, before);
    },
  });

  const live = createLiveSessions(workspace, assistant);

  return { assistant, live };
}
