import { createClient as createDouyinClient } from '@elysionjs/dylive-ws';
import type { LiveEvent as DouyinEvent, LiveUser as DouyinUser } from '@elysionjs/dylive-ws';

import type {
  ActivityDetail,
  LiveChat,
  LiveChatOptions,
  LivePlatformAdapter,
  LiveViewer,
  ProfileTab,
  RoomProfile,
  RoomProfileOptions,
  ViewerProfile,
} from './index.ts';
import { field, getJson, parseRoomId, userAgent } from './shared.ts';

const douyinOrigin = 'https://live.douyin.com';

/** 抖音接口需要 ttwid：优先用登录 cookie 里的，没有时从首页取一个匿名的。 */
async function douyinCookie(cookie: string | null | undefined, signal?: AbortSignal) {
  if (cookie && /(?:^|;\s*)ttwid=/.test(cookie)) {
    return cookie;
  }

  const response = await fetch(`${douyinOrigin}/`, {
    headers: { 'user-agent': userAgent },
    signal,
  });

  const ttwid = response.headers
    .getSetCookie()
    .map(item => item.split(';')[0])
    .find(item => item?.startsWith('ttwid='));

  return [cookie, ttwid].filter(Boolean).join('; ');
}

async function fetchRoomProfile(
  roomId: string,
  { cookie, signal }: RoomProfileOptions = {},
): Promise<RoomProfile> {
  const query = new URLSearchParams({
    aid: '6383',
    app_name: 'douyin_web',
    live_id: '1',
    device_platform: 'web',
    language: 'zh-CN',
    browser_language: 'zh-CN',
    browser_platform: 'Win32',
    browser_name: 'Chrome',
    browser_version: '140.0.0.0',
    web_rid: roomId,
  });

  const body = await getJson(`${douyinOrigin}/webcast/room/web/enter/?${query}`, {
    headers: {
      'user-agent': userAgent,
      referer: `${douyinOrigin}/`,
      cookie: await douyinCookie(cookie, signal),
    },
    signal,
  });

  const room = ((body.data?.data as unknown[] | undefined)?.[0] ?? {}) as Record<string, unknown>;
  const owner = (room.owner ?? {}) as Record<string, unknown>;

  return {
    platform: 'douyin',
    roomId,
    streamer: field(owner.nickname),
    streamerId: field(owner.id_str),
    title: field(room.title),
    area: null,
    tags: [],
    followers: null,
    description: field(owner.signature)?.slice(0, 300) ?? null,
    live: room.status === 2 ? 'live' : 'offline',
  };
}

/** 开启隐私保护的观众在弹幕里只有占位 ID，不能当作身份。 */
function viewerUid(id: string | undefined) {
  return id && !/^1+$/.test(id) ? id : null;
}

/** 非负整数计数；0 等级在抖音表示未展示，另行处理。 */
function count(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 分享页接口提供作品数、获赞数和喜欢列表是否公开；失败时不影响主资料。 */
async function fetchShareInfo(secUid: string, signal?: AbortSignal) {
  try {
    const response = await fetch(
      `https://www.iesdouyin.com/web/api/v2/user/info/?sec_uid=${encodeURIComponent(secUid)}`,
      { headers: { 'user-agent': userAgent }, signal },
    );

    const body = (await response.json()) as { user_info?: Record<string, unknown> };

    return body.user_info ?? {};
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    return {};
  }
}

function douyinTabs(homepage: string, likesPublic: boolean): ProfileTab[] {
  return [
    {
      label: '作品',
      url: `${homepage}?showTab=post`,
      note: '公开发布的视频和图文，含合集、短剧子分区',
    },
    { label: '推荐', url: `${homepage}?showTab=recommend`, note: 'TA 转发推荐的内容' },
    {
      label: '喜欢',
      url: `${homepage}?showTab=like`,
      note: likesPublic ? '公开时可见' : '可能已设为私密',
    },
  ];
}

/** 直播接口的 UID 资料与分享页数据合并为主页资料。 */
function douyinProfile(
  user: Record<string, unknown>,
  share: Record<string, unknown>,
  secUid: string,
): ViewerProfile {
  const follow = (user.follow_info ?? {}) as Record<string, unknown>;
  const grade = (user.pay_grade ?? {}) as Record<string, unknown>;
  const likes = field(share.total_favorited);
  const homepage = `https://www.douyin.com/user/${encodeURIComponent(secUid)}`;

  return {
    name: field(user.nickname),
    sign: field(user.signature)?.slice(0, 200) ?? null,
    level: count(grade.level) === 0 ? null : count(grade.level),
    followers: count(follow.follower_count) ?? count(share.mplatform_followers_count),
    likes: likes && /^\d+$/.test(likes) ? Number(likes) : null,
    posts: count(share.aweme_count),
    official:
      field(user.verified_reason) ??
      field(share.custom_verify) ??
      field(share.enterprise_verify_reason),
    handle: field(user.display_id) ?? field(share.unique_id),
    homepage,
    tabs: douyinTabs(homepage, share.show_favorite_list !== false),
  };
}

/**
 * 直播接口按弹幕里的 UID 查资料并给出 sec_uid；主页地址只接受 sec_uid，分区链接都基于它生成。
 * 隐私保护的观众和查不到 sec_uid 的账号返回 null。
 */
async function fetchViewerProfile(
  viewerId: string,
  { signal }: { signal?: AbortSignal } = {},
): Promise<ViewerProfile | null> {
  const uid = viewerUid(viewerId.trim());

  if (!uid || !/^\d+$/.test(uid)) {
    return null;
  }

  const query = new URLSearchParams({ aid: '6383', target_uid: uid });

  const { data: user } = await getJson(`${douyinOrigin}/webcast/user/?${query}`, {
    headers: { 'user-agent': userAgent, referer: `${douyinOrigin}/` },
    signal,
  });

  const secUid = field(user?.sec_uid);

  if (!user || !secUid) {
    return null;
  }

  return douyinProfile(user, await fetchShareInfo(secUid, signal), secUid);
}

function douyinViewer(user: DouyinUser): LiveViewer {
  return {
    id: viewerUid(user.id),
    name: user.name === '' ? null : user.name,
    badge: user.fansClub ?? null,
    guardLevel: null,
    payLevel: user.payLevel ?? null,
  };
}

/** 抖音事件转为互动；连击礼物只在连击结束时上报一次（10 钻 = 1 元）。 */
function douyinActivity(event: DouyinEvent): ActivityDetail | undefined {
  if (event.type === 'gift') {
    if (event.gift.combo && !event.repeatEnd) {
      return undefined;
    }

    const counts = [event.comboCount, event.repeatCount, event.groupCount];
    const count = event.totalCount ?? counts.find(value => value > 0) ?? 1;

    const diamonds = event.gift.diamondCount;

    return {
      kind: 'gift',
      giftName: event.gift.name ?? '礼物',
      count,
      value: diamonds === undefined ? null : (diamonds * count) / 10,
    };
  }

  if (event.type === 'member') {
    return { kind: 'entry' };
  }

  return event.type === 'follow' ? { kind: 'follow' } : undefined;
}

function createChat({
  roomId,
  readCookie,
  onMessage,
  onActivity,
  onError,
}: LiveChatOptions): LiveChat {
  const room = parseRoomId(roomId);

  const client = createDouyinClient({
    roomId: room,
    cookie: readCookie,
    reconnect: { maxRetries: 3 },
  });

  client.on('error', onError);
  client.on('event', event => {
    const eventRoom = event.roomId ?? room;
    const viewer = douyinViewer(event.user);

    if (event.type === 'message') {
      onMessage({
        platform: 'douyin',
        roomId: eventRoom,
        sourceId: event.id ?? null,
        deduplicationKey: event.id ? `${eventRoom}:${event.id}` : null,
        authorId: viewer.id,
        authorName: viewer.name,
        viewer,
        text: event.content,
        receivedAt: Date.now(),
      });

      return;
    }

    const detail = douyinActivity(event);

    if (detail) {
      onActivity?.({
        platform: 'douyin',
        roomId: eventRoom,
        key: event.id ? `${eventRoom}:${event.id}` : null,
        viewer,
        receivedAt: Date.now(),
        ...detail,
      });
    }
  });

  return {
    start: () => client.start(),
    state: () => client.getStatus().status,
    dispose: () => client.dispose(),
  };
}

export const douyinAdapter: LivePlatformAdapter = {
  id: 'douyin',
  label: '抖音',
  capabilities: {
    danmaku: true,
    entry: true,
    gift: true,
    superChat: false,
    guard: false,
    viewerProfile: true,
    roomProfile: true,
    badgeLevel: true,
    payLevel: true,
    welcome: true,
  },
  createChat,
  fetchRoomProfile,
  fetchViewerProfile,
};
