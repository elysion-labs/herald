import type { LivePlatform } from '@herald/live';
import { parseSuggestion, suggestToolName } from '@herald/live-assistant/suggestion';
import {
  QueryClient,
  QueryClientProvider,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import Lightbulb from 'kubai-icons-react/icons/lightbulb';
import Messages from 'kubai-icons-react/icons/messages';
import Moon from 'kubai-icons-react/icons/moon';
import SkillsIcon from 'kubai-icons-react/icons/sparkles';
import Sun from 'kubai-icons-react/icons/sun';
import Tv from 'kubai-icons-react/icons/tv';
import {
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
  PanelLeft,
  PanelRight,
  Plus,
  Radio,
  Shrink,
  X,
} from 'lucide-react';
import {
  Activity,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { usePanelRef } from 'react-resizable-panels';

import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Message, MessageContent } from '@/components/ui/message';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';

import { attachmentPattern } from '../shared/attachments.ts';
import { liveActionKey, LiveControl } from './assistant-mode.tsx';
import type { Conversation } from './assistant-mode.tsx';
import { AssistantSettingsChangeCard } from './assistant-settings-change-card.tsx';
import { BrowserPane } from './browser-pane.tsx';
import { AttachmentChip, ChatComposer } from './chat-composer.tsx';
import type { ComposerMessage } from './chat-composer.tsx';
import { ChatMarkdown } from './chat-markdown.tsx';
import { chatModelKey } from './chat-model-controls.tsx';
import { TraceGroup } from './chat-trace.tsx';
import type { ChatTrace } from './chat-trace.tsx';
import { usageKey } from './context-usage.tsx';
import { DanmakuPanel } from './danmaku-panel.tsx';
import { kubaiMixed } from './kubai-colors.ts';
import { PlatformIcons } from './live-status.tsx';
import { MemoryPage, memorySearch } from './memory-page.tsx';
import { desktopTab, NavigationRail } from './navigation-rail.tsx';
import type { DesktopTab } from './navigation-rail.tsx';
import { NotificationSoundListener } from './notification-settings.tsx';
import { PlatformLoginDialog } from './platform-login-dialog.tsx';
import { platformAccountQuery } from './platform-settings.tsx';
import {
  ReminderFailureCard,
  ReminderItem,
  ReminderProvider,
  useLiveReminder,
} from './reminders.tsx';
import type { LiveReminder } from './reminders.tsx';
import { rpc } from './rpc.ts';
import { filterSessions, SessionList, sessionSearch } from './session-list.tsx';
import { SettingsPage, settingsSearch } from './settings-page.tsx';
import { keepSubscribed } from './subscription.ts';
import { SuggestionLines, SuggestionPanel } from './suggestion-panel.tsx';
import { TodoPanel, TodoToggle } from './todo-panel.tsx';
import { VersionInfo } from './version-info.tsx';
import { VoiceCaptureProvider } from './voice-capture.tsx';
import {
  conversationsKey,
  useConversations,
  useWorkspace,
  WorkspaceContext,
  workspaceKey,
  workspaceListQuery,
} from './workspace-context.ts';
import { WorkspaceSwitcher } from './workspace-switcher.tsx';

import './style.css';

const activeWorkspaceKey = 'herald-active-workspace';
const activeChatKey = (id: string) => `herald-active-chat:${id}`;
type LiveReplies =
  Awaited<ReturnType<typeof rpc.conversations.send>> extends AsyncIterable<infer Replies>
    ? Replies
    : never;

const skills = [
  { id: 'find-live-topic', label: '找直播话题', icon: Lightbulb, color: kubaiMixed.lightbulb },
  { id: 'find-trending-videos', label: '找热门视频', icon: Tv, color: kubaiMixed.tv },
] as const;

function useCurrentConversation() {
  const { data } = useConversations();
  const pathname = useLocation({ select: location => location.pathname });
  const tab = desktopTab(pathname);

  if (tab === '/live') {
    return data?.find(item => item.mode === 'assistant');
  }

  return data?.find(item => pathname === `/chat/${item.id}`);
}

function useStoredFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => {
    const stored = localStorage.getItem(key);

    return stored === null ? initial : stored === 'true';
  });

  useEffect(() => {
    localStorage.setItem(key, String(value));
  }, [key, value]);

  return [value, setValue] as const;
}

function useCreateConversation() {
  const { id: workspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: () => rpc.conversations.create({ workspaceId }),
    async onSuccess(conversation) {
      await queryClient.invalidateQueries({ queryKey: conversationsKey(workspaceId) });

      if (localStorage.getItem(activeWorkspaceKey) === workspaceId) {
        await navigate({ to: '/chat/$id', params: { id: conversation.id }, search: {} });
      }
    },
  });
}

interface Shell {
  danmakuOpen: boolean;
  setDanmakuOpen: (open: boolean) => void;
  todosOpen: boolean;
  setTodosOpen: (open: boolean) => void;
  openLogin: (platform: LivePlatform, trigger: HTMLButtonElement) => void;
}

const shellContext = createContext<Shell>({
  danmakuOpen: true,
  setDanmakuOpen: () => undefined,
  todosOpen: false,
  setTodosOpen: () => undefined,
  openLogin: () => undefined,
});

function WorkspaceShell({ switcher }: { switcher: React.ReactNode }) {
  const client = useQueryClient();
  const { id: workspaceId } = useWorkspace();
  const tab = useLocation({ select: location => desktopTab(location.pathname) });
  const hasList = tab === '/chat' || tab === '/memory' || tab === '/settings';
  const [listOpen, setListOpen] = useStoredFlag('herald-list-open', true);
  const [browserOpen, setBrowserOpen] = useStoredFlag('herald-browser-open', false);
  const [danmakuOpen, setDanmakuOpen] = useStoredFlag('herald-live-danmaku-open', true);
  const [todosOpen, setTodosOpen] = useStoredFlag('herald-live-todos-open', false);

  const [login, setLogin] = useState<{
    platform: LivePlatform;
    trigger: HTMLButtonElement;
    open: boolean;
  }>();

  const shell: Shell = {
    danmakuOpen,
    setDanmakuOpen,
    todosOpen,
    setTodosOpen,
    openLogin: (platform, trigger) => setLogin({ platform, trigger, open: true }),
  };

  return (
    <shellContext.Provider value={shell}>
      <div className="desktop">
        <Topbar
          tab={tab}
          panelOpen={hasList && listOpen}
          onTogglePanel={hasList ? () => setListOpen(!listOpen) : undefined}
        />
        <div className="desktop-body">
          <NavigationRail switcher={switcher} current={tab} />
          <div className="stage" data-list={hasList && listOpen}>
            {/* 直播页常驻：切走时只隐藏，回来不用重新渲染整段直播会话和弹幕。 */}
            <Activity mode={tab === '/live' ? 'visible' : 'hidden'}>
              <LivePage />
            </Activity>
            <Outlet />
            <div className="workspace-browser-layer">
              <BrowserPane
                open={browserOpen}
                full={tab === '/browser'}
                onOpenChange={setBrowserOpen}
              />
            </div>
          </div>
        </div>
        {login && (
          <PlatformLoginDialog
            key={login.platform}
            workspaceId={workspaceId}
            platform={login.platform}
            open={login.open}
            trigger={login.trigger}
            onClose={confirmed => {
              setLogin({ ...login, open: false });

              if (confirmed) {
                const { platform } = login;
                const input = { workspaceId, platform };
                void client
                  .query(platformAccountQuery(workspaceId, platform))
                  .then(account => {
                    if (account.status === 'signed-in') {
                      return rpc.rooms.reconnect(input);
                    }
                  })
                  .catch(() => undefined);
              }
            }}
            onExited={() => setLogin(undefined)}
          />
        )}
      </div>
    </shellContext.Provider>
  );
}

/** 跟踪 hash 历史的当前位置与可前进的上限，用于启用 / 禁用前进后退。 */
function useHistoryPosition() {
  const router = useRouter();

  const [position, setPosition] = useState(() => {
    const index = router.history.location.state.__TSR_index;

    return { index, top: index };
  });

  useEffect(
    () =>
      router.history.subscribe(({ location, action }) => {
        const index = location.state.__TSR_index;

        setPosition(previous => ({
          index,
          top: action.type === 'PUSH' ? index : Math.max(previous.top, index),
        }));
      }),
    [router],
  );

  return {
    canBack: position.index > 0,
    canForward: position.index < position.top,
    back: () => router.history.back(),
    forward: () => router.history.forward(),
  };
}

function WindowNav() {
  const history = useHistoryPosition();

  return (
    <div className="window-nav">
      <Button
        variant="ghost"
        size="icon-sm"
        className="rounded-lg"
        aria-label="后退页面"
        disabled={!history.canBack}
        onClick={history.back}
      >
        <ArrowLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="rounded-lg"
        aria-label="前进页面"
        disabled={!history.canForward}
        onClick={history.forward}
      >
        <ArrowRight />
      </Button>
    </div>
  );
}

const pageTitles: Record<DesktopTab, string> = {
  '/live': '直播',
  '/chat': '会话',
  '/browser': '浏览器',
  '/memory': '记忆',
  '/settings': '设置',
};

function Topbar({
  tab,
  panelOpen,
  onTogglePanel,
}: {
  tab: DesktopTab;
  panelOpen: boolean;
  onTogglePanel?: () => void;
}) {
  return (
    <header className="topbar drag">
      <div className="window-rail-control">
        <Button
          variant="ghost"
          size="icon-sm"
          className="panel-toggle text-muted-foreground rounded-lg"
          aria-label={panelOpen ? '收起第二栏' : '展开第二栏'}
          aria-controls={onTogglePanel ? 'workspace-list' : undefined}
          aria-expanded={panelOpen}
          disabled={!onTogglePanel}
          onClick={onTogglePanel}
        >
          <PanelLeft />
        </Button>
      </div>
      <WindowNav />
      <ConversationTitle tab={tab} />
      {tab !== '/live' && (
        <Button asChild variant="ghost" size="sm" className="text-muted-foreground rounded-lg">
          <Link to="/live">
            <Radio data-icon="inline-start" />
            返回直播助手
          </Link>
        </Button>
      )}
      <ThemeToggle />
    </header>
  );
}

function ThemeToggle() {
  const [nativeDark, setNativeDark] = useState<boolean>();
  const dark = nativeDark ?? initialDark;

  const saveTheme = useMutation({
    mutationFn: (theme: 'light' | 'dark') => rpc.settings.saveTheme(theme),
    onSuccess: setNativeDark,
  });

  useLayoutEffect(() => {
    applyTheme(dark);
  }, [dark]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void keepSubscribed({
      signal,
      async run(connected) {
        const updates = await rpc.settings.watchTheme(undefined, { signal });
        connected();

        for await (const dark of updates) {
          setNativeDark(dark);
        }
      },
      onConnected: () => undefined,
      onDisconnected: error => console.error('主题订阅失败', error),
    });

    return () => controller.abort();
  }, []);

  const label = dark ? '切换为浅色主题' : '切换为深色主题';
  const Icon = dark ? Sun : Moon;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground ml-auto rounded-lg"
        aria-label={label}
        title={label}
        disabled={nativeDark === undefined || saveTheme.isPending}
        onClick={() => saveTheme.mutate(dark ? 'light' : 'dark')}
      >
        <Icon
          className="size-[22px]"
          color={dark ? kubaiMixed.sun : kubaiMixed.moon}
          trigger="parent"
          aria-hidden="true"
        />
      </Button>
      {saveTheme.isError && (
        <span className="sr-only" role="alert">
          无法保存主题：{saveTheme.error.message}
        </span>
      )}
    </>
  );
}

function ConversationTitle({ tab }: { tab: DesktopTab }) {
  const conversation = useCurrentConversation();

  if (!conversation) {
    return <h1 className="text-sm font-medium">{pageTitles[tab]}</h1>;
  }

  return (
    <div key={conversation.id} className="topbar-title flex min-w-0 items-center gap-2.5">
      {conversation.mode === 'chat' && (
        <PlatformIcons platforms={conversation.livePlatforms} size={16} />
      )}
      <h1 className="truncate text-sm font-medium">{conversation.title}</h1>
      {conversation.mode === 'assistant' && <LiveControl conversation={conversation} />}
    </div>
  );
}

function LivePage() {
  const { danmakuOpen, setDanmakuOpen, todosOpen, setTodosOpen } = useContext(shellContext);
  const danmaku = usePanelRef();
  const danmakuReveal = useRef<HTMLDivElement>(null);
  const query = useConversations();
  const conversation = query.data?.find(item => item.mode === 'assistant');
  const hasConversation = Boolean(conversation);

  useLayoutEffect(() => {
    const panel = danmaku.current;

    if (!panel) {
      return;
    }

    if (danmakuOpen) {
      danmakuReveal.current?.style.removeProperty('--danmaku-closing-width');

      if (panel.isCollapsed()) {
        panel.expand();
      }
    } else if (!panel.isCollapsed()) {
      danmakuReveal.current?.style.setProperty(
        '--danmaku-closing-width',
        `${panel.getSize().inPixels}px`,
      );
      panel.collapse();
    }
  }, [danmaku, danmakuOpen, hasConversation]);

  if (!conversation) {
    return (
      <main className="route-content page">
        <p role={query.error ? 'alert' : 'status'} className="text-muted-foreground text-sm">
          {query.error?.message ?? '正在读取直播助手…'}
        </p>
      </main>
    );
  }

  return (
    <div className="route-content live-page">
      <ResizablePanelGroup
        className="h-full"
        orientation="horizontal"
        id="herald-live"
        onLayoutChanged={(layout, { isUserInteraction }) => {
          if (isUserInteraction) {
            setDanmakuOpen(layout.danmaku > 0);
          }
        }}
      >
        <ResizablePanel id="conversation" minSize="300px">
          <div className="relative h-full">
            <ConversationBody conversation={conversation} showDanmakuToggle />
            {todosOpen && <TodoPanel onClose={() => setTodosOpen(false)} />}
          </div>
        </ResizablePanel>
        <ResizableHandle className="workbench-divider" aria-label="调整直播建议宽度" />
        <ResizablePanel id="suggestions" defaultSize="320px" minSize="260px" maxSize="40%">
          <SuggestionPanel conversationId={conversation.id} />
        </ResizablePanel>
        <ResizableHandle
          className="workbench-divider"
          data-collapsed={!danmakuOpen || undefined}
          aria-label="调整实时弹幕宽度"
        />
        <ResizablePanel
          id="danmaku"
          panelRef={danmaku}
          defaultSize="260px"
          minSize="220px"
          maxSize="30%"
          collapsible
          collapsedSize={0}
          style={{ position: 'relative', overflow: 'visible' }}
        >
          <div ref={danmakuReveal} className="danmaku-reveal" inert={!danmakuOpen}>
            <DanmakuPanel key={conversation.id} />
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

function DanmakuToggle() {
  const { danmakuOpen, setDanmakuOpen, todosOpen, setTodosOpen } = useContext(shellContext);
  const label = danmakuOpen ? '收起实时弹幕' : '展开实时弹幕';

  return (
    <div className="flex shrink-0 justify-end gap-0.5 px-2 pt-2">
      <TodoToggle open={todosOpen} onToggle={() => setTodosOpen(!todosOpen)} />
      <Button
        variant="ghost"
        size="icon-sm"
        className="panel-toggle text-muted-foreground rounded-lg"
        aria-label={label}
        title={label}
        aria-expanded={danmakuOpen}
        aria-controls={danmakuOpen ? 'live-danmaku' : undefined}
        onClick={() => setDanmakuOpen(!danmakuOpen)}
      >
        <PanelRight />
      </Button>
    </div>
  );
}

function ConversationBody({
  conversation,
  showDanmakuToggle,
}: {
  conversation: Conversation;
  showDanmakuToggle?: boolean;
}) {
  return (
    <main className="flex h-full min-w-0 flex-col" aria-label="会话内容">
      {showDanmakuToggle && <DanmakuToggle />}
      <ReminderFailureCard
        conversationId={conversation.id}
        isAssistant={conversation.mode === 'assistant'}
      />
      <div className="relative min-h-0 flex-1">
        <ChatSession key={conversation.id} conversation={conversation} />
      </div>
    </main>
  );
}

function ChatLayout() {
  const query = useConversations();
  const search = chatLayoutRoute.useSearch();
  const create = useCreateConversation();

  return (
    <>
      <SessionList
        conversations={filterSessions(query.data, search)}
        search={search}
        error={create.error ?? query.error}
        create={() => create.mutate()}
        creating={create.isPending}
      />
      <div className="route-content">
        <Outlet />
      </div>
    </>
  );
}

function ChatHome() {
  const { id: workspaceId } = useWorkspace();
  const query = useConversations();
  const search = chatLayoutRoute.useSearch();
  const chats = filterSessions(query.data, search);
  const stored = sessionStorage.getItem(activeChatKey(workspaceId));
  const selected = chats?.find(item => item.id === stored) ?? chats?.[0];

  if (selected) {
    return <Navigate to="/chat/$id" params={{ id: selected.id }} search={search} replace />;
  }

  if (!query.isSuccess) {
    return (
      <p role={query.error ? 'alert' : 'status'} className="text-muted-foreground p-6 text-sm">
        {query.error?.message ?? '正在读取会话…'}
      </p>
    );
  }

  return <EmptySessions archivedOnly={search.filter === 'live'} />;
}

function EmptySessions({ archivedOnly }: { archivedOnly: boolean }) {
  const create = useCreateConversation();

  return (
    <Empty className="surface-enter h-full">
      <EmptyHeader>
        <EmptyMedia>
          <Messages size={32} color={kubaiMixed.empty} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {archivedOnly ? '暂无往期直播' : '开始一段对话'}
        </EmptyTitle>
        <EmptyDescription>
          {archivedOnly ? '下播后，本场会话会归档到这里。' : '新建会话，向 Herald 提问。'}
        </EmptyDescription>
      </EmptyHeader>
      {!archivedOnly && (
        <EmptyContent>
          <Button variant="outline" disabled={create.isPending} onClick={() => create.mutate()}>
            <Plus data-icon="inline-start" />
            新建会话
          </Button>
        </EmptyContent>
      )}
      {create.error && (
        <p role="alert" className="error">
          {create.error.message}
        </p>
      )}
    </Empty>
  );
}

function Chat() {
  const { id } = chatRoute.useParams();
  const { id: workspaceId } = useWorkspace();
  const search = chatLayoutRoute.useSearch();
  const query = useConversations();
  const conversation = query.data?.find(item => item.id === id);
  const isChat = conversation?.mode === 'chat';

  useEffect(() => {
    if (isChat) {
      sessionStorage.setItem(activeChatKey(workspaceId), id);
    }
  }, [isChat, id, workspaceId]);

  if (!query.isSuccess) {
    return (
      <p role={query.error ? 'alert' : 'status'} className="text-muted-foreground p-6 text-sm">
        {query.error?.message ?? '正在读取会话…'}
      </p>
    );
  }

  if (!conversation) {
    return <Navigate to="/chat" search={search} replace />;
  }

  return isChat ? (
    <ConversationBody conversation={conversation} />
  ) : (
    <Navigate to="/live" replace />
  );
}

const skillById = new Map<string, (typeof skills)[number]>(skills.map(item => [item.id, item]));
const expandedSkill = /^<skill name="([^"]+)"[^>]*>[\s\S]*?\n<\/skill>(?:\n\n|$)/;
const commandSkill = /^\/skill:(\S+)(?:\s+|$)/;

/**
 * pi 会把 `/skill:名称 正文` 展开成 `<skill name="…" location="…">…</skill>\n\n正文` 存进历史；
 * 发送中的消息仍是原始命令。两种形式都只保留技能名与用户正文。
 */
function parseSkillMessage(text: string) {
  const names: string[] = [];
  let body = text;

  for (
    let match = expandedSkill.exec(body) ?? commandSkill.exec(body);
    match;
    match = expandedSkill.exec(body) ?? commandSkill.exec(body)
  ) {
    names.push(match[1]);
    body = body.slice(match[0].length);
  }

  return { skills: names, body };
}

function SkillTag({ skill, onRemove }: { skill: string; onRemove?: () => void }) {
  const info = skillById.get(skill);
  const Icon = info?.icon;

  return (
    <span className="skill-tag bg-secondary text-foreground/90 inline-flex h-6 w-fit items-center gap-1 rounded-full pr-1 pl-1.5 text-xs">
      {Icon ? <Icon size={14} color={info.color} /> : <SkillsIcon size={14} />}
      {info?.label ?? skill}
      {onRemove ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground hover:bg-background/60 grid size-4 place-items-center rounded-full transition-colors"
          aria-label="移除技能"
          onClick={onRemove}
        >
          <X className="size-3" />
        </button>
      ) : (
        <span className="w-1" />
      )}
    </span>
  );
}

function UserText({ text, images, files }: { text: string; images: string[]; files: string[] }) {
  const { skills: used, body: withFiles } = parseSkillMessage(text);
  const attached = [...files, ...[...withFiles.matchAll(attachmentPattern)].map(match => match[1])];
  const body = withFiles.replace(attachmentPattern, '').trim();

  return (
    <div className="flex flex-col items-end gap-1.5">
      {used.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1">
          {used.map(skill => (
            <SkillTag key={skill} skill={skill} />
          ))}
        </div>
      )}
      {images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {images.map((source, index) => (
            <img
              key={index}
              src={source}
              alt=""
              className="border-border max-h-40 max-w-60 rounded-xl border object-cover"
            />
          ))}
        </div>
      )}
      {attached.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1">
          {attached.map((name, index) => (
            <AttachmentChip key={`${name}-${index}`} name={name} />
          ))}
        </div>
      )}
      {body && (
        <Bubble align="end" variant="muted">
          <BubbleContent className="leading-relaxed whitespace-pre-wrap">{body}</BubbleContent>
        </Bubble>
      )}
    </div>
  );
}

type ChatTurnData = Pick<
  Awaited<ReturnType<typeof rpc.conversations.history>>[number],
  'text' | 'traces'
>;

function UserTurn({
  text,
  images = [],
  files = [],
}: {
  text: string;
  images?: string[];
  files?: string[];
}) {
  return (
    <Message className="mx-auto w-full max-w-3xl px-6 pb-6" align="end">
      <MessageContent>
        <UserText text={text} images={images} files={files} />
      </MessageContent>
    </Message>
  );
}

type AssistantSegment =
  | { kind: 'trace'; traces: ChatTrace[] }
  | {
      kind: 'settings-change';
      change: NonNullable<Extract<ChatTrace, { kind: 'tool' }>['settingsChange']>;
    }
  | { kind: 'suggestion'; inputs: string[] }
  | { kind: 'text'; text: string };

/**
 * 一轮回复可能跨多条 assistant 消息，连续的思考和工具调用合成一组，正文按原顺序穿插；
 * 给主播的建议（suggest）单独渲染成话术列表，不收进过程里。
 */
function assistantSegments(turns: readonly ChatTurnData[]) {
  const segments: AssistantSegment[] = [];

  for (const turn of turns) {
    for (const trace of turn.traces) {
      const last = segments.at(-1);

      if (trace.kind === 'tool' && trace.settingsChange) {
        segments.push({ kind: 'settings-change', change: trace.settingsChange });
      } else if (trace.kind === 'tool' && trace.name === suggestToolName) {
        if (last?.kind === 'suggestion') {
          last.inputs.push(trace.input);
        } else {
          segments.push({ kind: 'suggestion', inputs: [trace.input] });
        }
      } else if (last?.kind === 'trace') {
        last.traces.push(trace);
      } else {
        segments.push({ kind: 'trace', traces: [trace] });
      }
    }

    if (turn.text) {
      segments.push({ kind: 'text', text: turn.text });
    }
  }

  return segments;
}

function SuggestionSegment({ inputs }: { inputs: string[] }) {
  const suggestion = parseSuggestion(inputs);

  return suggestion ? (
    <div className="suggestion-card">
      <SuggestionLines suggestion={suggestion} />
    </div>
  ) : null;
}

function AssistantTurn({
  turns,
  streaming = false,
}: {
  turns: readonly ChatTurnData[];
  streaming?: boolean;
}) {
  const segments = assistantSegments(turns);

  return (
    <Message className="mx-auto w-full max-w-3xl px-6 pb-6" align="start">
      <MessageContent>
        {segments.map((segment, index) => {
          const live = streaming && index === segments.length - 1;

          if (segment.kind === 'trace') {
            return <TraceGroup key={index} traces={segment.traces} live={live} />;
          }

          if (segment.kind === 'suggestion') {
            return <SuggestionSegment key={index} inputs={segment.inputs} />;
          }

          if (segment.kind === 'settings-change') {
            return (
              <AssistantSettingsChangeCard key={segment.change.changeId} change={segment.change} />
            );
          }

          return <ChatMarkdown key={index} content={segment.text} streaming={live} />;
        })}
      </MessageContent>
    </Message>
  );
}

type HistoryMessage = Awaited<ReturnType<typeof rpc.conversations.history>>[number];

type HistoryEntry =
  | { kind: 'message'; message: HistoryMessage }
  | { kind: 'assistant'; id: string; turns: HistoryMessage[] };

/** 连续的 assistant 消息属于同一轮回复，合并后一起显示。 */
function groupHistory(messages: readonly HistoryMessage[]) {
  const entries: HistoryEntry[] = [];

  for (const message of messages) {
    const last = entries.at(-1);

    if (message.role !== 'assistant') {
      entries.push({ kind: 'message', message });
    } else if (last?.kind === 'assistant') {
      last.turns.push(message);
    } else {
      entries.push({ kind: 'assistant', id: message.id, turns: [message] });
    }
  }

  return entries;
}

function HistoryItem({ entry }: { entry: HistoryEntry }) {
  if (entry.kind === 'assistant') {
    return <AssistantTurn turns={entry.turns} />;
  }

  const { message } = entry;

  if (message.role === 'reminder') {
    return message.trigger ? <ReminderItem trigger={message.trigger} /> : null;
  }

  if (message.role === 'system') {
    return (
      <p className="text-muted-foreground mx-auto my-3 flex max-w-3xl items-center justify-center gap-1.5 px-6 text-xs">
        <Shrink className="size-3.5 shrink-0" aria-hidden="true" />
        {message.text}
      </p>
    );
  }

  return <UserTurn text={message.text} images={message.images} />;
}

function LiveReminderItem({ reminder }: { reminder: LiveReminder }) {
  return (
    <>
      <ReminderItem trigger={reminder.trigger} live={reminder.turns.length === 0} />
      {reminder.turns.length > 0 && <AssistantTurn turns={reminder.turns} streaming />}
    </>
  );
}

function PendingTurn({ message }: { message?: ComposerMessage }) {
  const attachments = message?.attachments ?? [];

  return (
    <UserTurn
      text={message?.text ?? ''}
      images={attachments.flatMap(file =>
        file.mimeType.startsWith('image/') ? [`data:${file.mimeType};base64,${file.data}`] : [],
      )}
      files={attachments.flatMap(file => (file.mimeType.startsWith('image/') ? [] : [file.name]))}
    />
  );
}

function ChatTranscript({
  messages,
  error,
  pending,
  replies,
  reminder,
}: {
  messages?: Awaited<ReturnType<typeof rpc.conversations.history>>;
  error?: string;
  pending?: ComposerMessage;
  replies: LiveReplies;
  reminder?: LiveReminder;
}) {
  const isSending = pending !== undefined;
  const hasMessages = Boolean(messages?.length) || isSending;

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller>
        <MessageScrollerViewport className="chat-message-viewport" data-has-messages={hasMessages}>
          <MessageScrollerContent aria-busy={isSending} className="chat-message-content gap-0">
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {groupHistory(messages ?? []).map(entry => {
              const id = entry.kind === 'assistant' ? entry.id : entry.message.id;

              return (
                <MessageScrollerItem
                  key={id}
                  messageId={id}
                  scrollAnchor={entry.kind === 'message' && entry.message.role === 'user'}
                >
                  <HistoryItem entry={entry} />
                </MessageScrollerItem>
              );
            })}
            {reminder && (
              <MessageScrollerItem messageId="reminder">
                <LiveReminderItem reminder={reminder} />
              </MessageScrollerItem>
            )}
            {isSending && (
              <MessageScrollerItem messageId="pending" scrollAnchor>
                <PendingTurn message={pending} />
                {replies.length === 0 && (
                  <Trace className="mx-auto max-w-3xl px-6 pb-6">
                    <TraceLine status="running">
                      <TraceIcon>
                        <LoaderCircle className="animate-spin" />
                      </TraceIcon>
                      <TraceTitle>处理中</TraceTitle>
                    </TraceLine>
                  </Trace>
                )}
              </MessageScrollerItem>
            )}
            {isSending && replies.length > 0 && (
              <MessageScrollerItem messageId="reply">
                <AssistantTurn turns={replies} streaming />
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton className="chat-scroll-button" aria-label="滚到最新消息" />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function useComposerPlacement(
  body: React.RefObject<HTMLDivElement | null>,
  composer: React.RefObject<HTMLDivElement | null>,
  centered: boolean,
) {
  useLayoutEffect(() => {
    const viewport = body.current;
    const overlay = composer.current;

    if (!viewport || !overlay) {
      return;
    }

    const stage = viewport.closest<HTMLElement>('.stage');

    const update = () => {
      const bounds = overlay.getBoundingClientRect();
      // 语音字幕浮在输入框上方，留白要一起算上，否则会挡住最后的消息和「回到底部」按钮。
      const caption = overlay.querySelector<HTMLElement>('[data-voice-caption]');
      const top = Math.min(bounds.top, caption?.getBoundingClientRect().top ?? bounds.top);
      const clearance = `${Math.ceil(bounds.bottom - top) + 12}px`;

      viewport.style.setProperty('--composer-clearance', centered ? '0px' : clearance);

      if (centered && stage) {
        const bottom = Math.ceil(bounds.bottom - stage.getBoundingClientRect().top);
        stage.style.setProperty('--conversation-float-top', `${bottom + 12}px`);
      } else {
        // 浏览器浮窗只避开输入框本身；字幕是临时的，算进去会让浮窗随字幕被顶高、拖不到下面。
        stage?.style.setProperty(
          '--conversation-composer-clearance',
          `${Math.ceil(bounds.height) + 12}px`,
        );
      }
    };

    // update 会改变被观察元素的布局，放到下一帧执行，避免 ResizeObserver 循环告警。
    let frame = 0;

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };

    const observer = new ResizeObserver(schedule);

    // 字幕随识别结果出现、消失和换行，单靠输入框的尺寸变化感知不到。
    const captions = new MutationObserver(() => {
      const caption = overlay.querySelector<HTMLElement>('[data-voice-caption]');

      if (caption) {
        observer.observe(caption);
      }

      schedule();
    });

    observer.observe(viewport);
    observer.observe(overlay);
    captions.observe(overlay, { childList: true, subtree: true });
    update();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      captions.disconnect();
      stage?.style.removeProperty('--conversation-float-top');
      stage?.style.removeProperty('--conversation-composer-clearance');
    };
  }, [body, composer, centered]);
}

function ChatSession({ conversation }: { conversation: Conversation }) {
  const { id } = conversation;
  const { id: workspaceId } = useWorkspace();
  const input = useRef<HTMLTextAreaElement>(null);
  const chatBody = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const [replies, setReplies] = useState<LiveReplies>([]);
  const savingModel = useIsMutating({ mutationKey: chatModelKey(workspaceId, id) }) > 0;
  const queryClient = useQueryClient();

  const historyQuery = {
    queryKey: [...workspaceKey(workspaceId), 'history', id],
    queryFn: () => rpc.conversations.history({ workspaceId, id }),
  };

  const history = useQuery({ ...historyQuery, refetchOnWindowFocus: false });

  const reminder = useLiveReminder(id);
  const compactionKey = [...workspaceKey(workspaceId), 'compact', id];
  const compacting = useIsMutating({ mutationKey: compactionKey }) > 0;

  const compact = useMutation({
    mutationKey: compactionKey,
    mutationFn: () => rpc.conversations.compact({ workspaceId, id }),
    async onSuccess(result) {
      if (result.status === 'compacted') {
        await Promise.all([
          queryClient.invalidateQueries(historyQuery),
          queryClient.invalidateQueries({ queryKey: usageKey(workspaceId, id) }),
        ]);
      }
    },
  });

  const send = useMutation({
    async mutationFn(message: ComposerMessage) {
      setReplies([]);
      const stream = await rpc.conversations.send({ workspaceId, id, ...message });

      for await (const updates of stream) {
        setReplies(updates);
      }
    },
    onSuccess() {
      input.current?.focus();
    },
    async onSettled() {
      await Promise.all([
        queryClient.invalidateQueries(historyQuery),
        queryClient.invalidateQueries({ queryKey: usageKey(workspaceId, id) }),
        queryClient.invalidateQueries({ queryKey: conversationsKey(workspaceId) }),
      ]);
    },
  });

  // 助手会话无论是否开播都用底部输入框布局，只有普通会话的空状态居中显示欢迎语。
  const centered =
    conversation.mode !== 'assistant' && history.data?.length === 0 && !send.isPending && !reminder;

  const busy = send.isPending || compacting;

  useComposerPlacement(chatBody, composer, centered);

  return (
    <section className="chat surface-enter" aria-label="对话">
      <div ref={chatBody} className="chat-body">
        <ChatTranscript
          messages={history.data}
          error={history.error?.message}
          pending={send.isPending ? send.variables : undefined}
          replies={replies}
          reminder={reminder}
        />
        <div ref={composer} className="chat-composer" data-centered={centered}>
          {centered && <h2 className="chat-welcome">今天想聊点什么？</h2>}
          <ChatComposer
            id={id}
            conversation={conversation}
            input={input}
            busy={busy}
            locked={busy || savingModel}
            compacting={compacting}
            compactDisabled={Boolean(reminder)}
            centered={centered}
            sendError={send.error}
            onDismissError={send.reset}
            onSend={message => send.mutateAsync(message)}
            onCompact={() => compact.mutateAsync()}
          />
        </div>
      </div>
    </section>
  );
}

function SettingsRoutePage() {
  const { openLogin } = useContext(shellContext);
  const { section } = settingsRoute.useSearch();

  return <SettingsPage section={section} openLogin={openLogin} />;
}

function WorkspaceDesktop({ switcher }: { switcher: React.ReactNode }) {
  const { id } = useWorkspace();
  const { data } = useConversations();
  const assistant = data?.find(item => item.mode === 'assistant');

  const liveVisible = useLocation({
    select: location => desktopTab(location.pathname) === '/live',
  });

  const ending = useIsMutating({ mutationKey: [...liveActionKey(id), 'end'] }) > 0;

  return (
    <VoiceCaptureProvider
      workspaceId={id}
      id={assistant?.id}
      liveStartedAt={assistant?.liveStartedAt ?? null}
      visible={liveVisible}
      ending={ending}
    >
      <WorkspaceShell switcher={switcher} />
    </VoiceCaptureProvider>
  );
}

function WorkspaceRoot() {
  const query = useQuery(workspaceListQuery);
  const [selected, setSelected] = useState(() => localStorage.getItem(activeWorkspaceKey));
  const navigate = useNavigate();
  const pathname = useLocation({ select: location => location.pathname });
  const active = query.data?.find(item => item.id === selected) ?? query.data?.[0];

  useEffect(() => {
    if (active) {
      localStorage.setItem(activeWorkspaceKey, active.id);
    }
  }, [active]);

  if (!active || !query.data) {
    return (
      <main className="grid h-full place-items-center gap-3">
        <div className="grid justify-items-center gap-3">
          <p role={query.error ? 'alert' : 'status'} className="text-muted-foreground text-sm">
            {query.error?.message ?? '正在读取工作区…'}
          </p>
          {query.isError && (
            <Button
              variant="outline"
              onClick={() => {
                void query.refetch();
              }}
            >
              重试
            </Button>
          )}
        </div>
      </main>
    );
  }

  function select(id: string) {
    localStorage.setItem(activeWorkspaceKey, id);
    setSelected(id);

    if (pathname.startsWith('/chat/')) {
      void navigate({ to: '/chat', search: {}, replace: true });
    } else if (pathname === '/memory') {
      void navigate({ to: '/memory', search: {}, replace: true });
    }
  }

  const switcher = (
    <WorkspaceSwitcher workspace={active} workspaces={query.data} onSelect={select} />
  );

  return (
    <VersionInfo>
      <WorkspaceContext value={active}>
        <ReminderProvider key={active.id}>
          <WorkspaceDesktop switcher={switcher} />
        </ReminderProvider>
      </WorkspaceContext>
    </VersionInfo>
  );
}

const rootRoute = createRootRoute({ component: WorkspaceRoot });

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => <Navigate to="/live" replace />,
});

const liveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live',
  // 直播页由 WorkspaceShell 常驻渲染。
  component: () => null,
});

const chatLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chat',
  component: ChatLayout,
  validateSearch: sessionSearch,
});

const sessionsRoute = createRoute({
  getParentRoute: () => chatLayoutRoute,
  path: '/',
  component: ChatHome,
});

const chatRoute = createRoute({
  getParentRoute: () => chatLayoutRoute,
  path: '$id',
  component: Chat,
});

const browserRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/browser',
  component: () => null,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: settingsSearch,
  component: SettingsRoutePage,
});

function MemoryRoutePage() {
  const { scope, id } = memoryRoute.useSearch();
  const navigate = memoryRoute.useNavigate();

  return (
    <MemoryPage
      selected={scope && id ? { scope, id } : undefined}
      onSelect={selection => void navigate({ search: selection ?? {} })}
    />
  );
}

const memoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/memory',
  validateSearch: memorySearch,
  component: MemoryRoutePage,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([
    homeRoute,
    liveRoute,
    chatLayoutRoute.addChildren([sessionsRoute, chatRoute]),
    browserRoute,
    settingsRoute,
    memoryRoute,
  ]),
  history: createHashHistory(),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const root = document.getElementById('root');

if (!root) {
  throw new Error('Missing application root');
}

const initialDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
const applyTheme = (dark: boolean) => document.documentElement.classList.toggle('dark', dark);
applyTheme(initialDark);

createRoot(root).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <NotificationSoundListener />
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
