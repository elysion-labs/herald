import type { LiveCapability, LivePlatformInfo } from '@herald/live';
import { giftPaces } from '@herald/live-assistant/settings';
import type { AssistantSettings, AssistantSettingsUpdate } from '@herald/live-assistant/settings';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

import { giftPaceLabels } from './assistant-setting-changes.tsx';
import { AssistantSettingsFiles } from './assistant-settings-files.tsx';
import { useRooms } from './live-status.tsx';
import { rpc } from './rpc.ts';
import { keepSubscribed } from './subscription.ts';
import { assistantSettingsKey, useWorkspace } from './workspace-context.ts';

const capabilitiesQuery = {
  queryKey: ['live-capabilities'],
  queryFn: () => rpc.live.capabilities(),
  staleTime: Infinity,
};

interface Availability {
  disabled: boolean;
  notice?: string;
}

function platformAvailability(
  platforms: readonly LivePlatformInfo[],
  feature: string,
  supported: (capabilities: LivePlatformInfo['capabilities']) => boolean,
): Availability {
  const unsupported = platforms.filter(({ capabilities }) => !supported(capabilities));
  const names = unsupported.map(({ label }) => label).join('、');

  return {
    disabled: unsupported.length === platforms.length,
    notice: names ? `${names}暂不支持${feature}。` : undefined,
  };
}

function capabilityAvailability(
  platforms: readonly LivePlatformInfo[],
  feature: string,
  ...required: LiveCapability[]
) {
  return platformAvailability(platforms, feature, capabilities =>
    required.every(capability => capabilities[capability]),
  );
}

function useAssistantSettings() {
  const client = useQueryClient();
  const { id: workspaceId } = useWorkspace();
  const queryKey = assistantSettingsKey(workspaceId);

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => rpc.assistant.settings({ workspaceId }, { signal }),
  });

  const save = useMutation({
    scope: { id: `assistant-settings:${workspaceId}` },
    mutationFn: (input: AssistantSettingsUpdate) =>
      rpc.assistant.saveSettings({ workspaceId, settings: input }),
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void keepSubscribed({
      signal,
      async run(connected) {
        const stream = await rpc.assistant.watchSettings({ workspaceId }, { signal });
        connected();

        for await (const _ of stream) {
          await client.invalidateQueries({ queryKey: assistantSettingsKey(workspaceId) });
        }
      },
      onConnected() {},
      onDisconnected: error => console.warn('直播助手设置订阅断开', error),
    });

    return () => controller.abort();
  }, [client, workspaceId]);

  return { query, save };
}

/** 失焦时提交的数字输入；非法值回退为当前值。 */
function NumberSetting({
  id,
  descriptionId,
  value,
  min,
  max,
  disabled,
  onCommit,
  step = 1,
}: {
  id: string;
  descriptionId?: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  /** 小于 1 时允许小数。 */
  step?: number;
}) {
  const [draft, setDraft] = useState(String(value));

  return (
    <Input
      id={id}
      aria-describedby={descriptionId}
      type="number"
      inputMode={step < 1 ? 'decimal' : 'numeric'}
      step={step}
      className="w-24 text-right tabular-nums"
      min={min}
      max={max}
      disabled={disabled}
      value={draft}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => {
        const next = Number(draft);

        const valid = Number.isFinite(next) && (step < 1 || Number.isInteger(next));

        if (valid && next >= min && next <= max && next !== value) {
          onCommit(next);
        } else {
          setDraft(String(value));
        }
      }}
    />
  );
}

function RuleRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
  availability,
  children,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  availability?: Availability;
  children?: React.ReactNode;
}) {
  return (
    <Field orientation="horizontal" data-disabled={availability?.disabled}>
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription id={`${id}-description`}>
          {description}
          {availability?.notice ? ` ${availability.notice}` : ''}
        </FieldDescription>
      </FieldContent>
      {children}
      <Switch
        id={id}
        checked={checked && !availability?.disabled}
        disabled={availability?.disabled}
        aria-describedby={`${id}-description`}
        onCheckedChange={onCheckedChange}
      />
    </Field>
  );
}

type Settings = AssistantSettings;
type GiftPace = Settings['gifts']['pace'];
type Save = (input: AssistantSettingsUpdate) => void;

/** 规则下面的子项：标题在左、开关或数字在右，略微缩进表示从属关系。 */
function SubField({
  id,
  label,
  notice,
  children,
}: {
  id: string;
  label: string;
  notice?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="settings-row flex items-center justify-between gap-4 pl-4">
      <div className="text-muted-foreground flex flex-col gap-1 text-sm">
        <label htmlFor={id}>{label}</label>
        {notice && <FieldDescription id={`${id}-capability`}>{notice}</FieldDescription>}
      </div>
      {children}
    </div>
  );
}

interface InteractionSettingsProps {
  settings: Settings;
  save: Save;
  platforms: readonly LivePlatformInfo[];
}

/** 说明里写清每档的等待时间和持续刷礼物时的提醒上限，方便主播取舍。 */
const giftPaceHints: Record<GiftPace, string> = {
  fast: '等 3 秒合并，持续刷礼物时每分钟最多约 20 次提醒',
  balanced: '等 8 秒合并，持续刷礼物时每分钟最多约 8 次提醒',
  calm: '等 20 秒合并，持续刷礼物时每分钟最多约 3 次提醒',
};

function GiftSettings({ settings: { gifts }, save, platforms }: InteractionSettingsProps) {
  const thanks = platformAvailability(
    platforms,
    '礼物答谢',
    caps => caps.gift || caps.superChat || caps.guard,
  );

  const gift = capabilityAvailability(platforms, '礼物事件', 'gift');
  const superChat = capabilityAvailability(platforms, '醒目留言', 'superChat');
  const guard = capabilityAvailability(platforms, '上舰事件', 'guard');

  return (
    <>
      <RuleRow
        id="rule-gifts"
        label="礼物答谢"
        description="短时间内的达标礼物合并答谢，醒目留言、上舰和大额礼物优先处理，不受常规提醒间隔限制"
        availability={thanks}
        checked={gifts.enabled}
        onCheckedChange={enabled => save({ gifts: { enabled } })}
      />
      <SubField id="rule-gifts-min" label="礼物最低金额（元）" notice={gift.notice}>
        <NumberSetting
          key={gifts.minValue}
          id="rule-gifts-min"
          descriptionId={gift.notice ? 'rule-gifts-min-capability' : undefined}
          value={gifts.minValue}
          min={0}
          max={100_000}
          step={0.1}
          disabled={!gifts.enabled || gift.disabled}
          onCommit={minValue => save({ gifts: { minValue } })}
        />
      </SubField>
      <SubField id="rule-gifts-pace" label="答谢节奏" notice={giftPaceHints[gifts.pace]}>
        <Select
          value={gifts.pace}
          disabled={!gifts.enabled || thanks.disabled}
          onValueChange={value => {
            const pace = giftPaces.find(item => item === value);

            if (pace) {
              save({ gifts: { pace } });
            }
          }}
        >
          <SelectTrigger
            id="rule-gifts-pace"
            className="w-24"
            aria-describedby="rule-gifts-pace-capability"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {giftPaces.map(pace => (
                <SelectItem key={pace} value={pace}>
                  {giftPaceLabels[pace]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </SubField>
      <SubField id="rule-gifts-sc" label="醒目留言" notice={superChat.notice}>
        <Switch
          id="rule-gifts-sc"
          checked={gifts.superChat && !superChat.disabled}
          disabled={!gifts.enabled || superChat.disabled}
          aria-describedby={superChat.notice ? 'rule-gifts-sc-capability' : undefined}
          onCheckedChange={superChat => save({ gifts: { superChat } })}
        />
      </SubField>
      <SubField id="rule-gifts-guard" label="上舰 / 开通大航海" notice={guard.notice}>
        <Switch
          id="rule-gifts-guard"
          checked={gifts.guard && !guard.disabled}
          disabled={!gifts.enabled || guard.disabled}
          aria-describedby={guard.notice ? 'rule-gifts-guard-capability' : undefined}
          onCheckedChange={guard => save({ gifts: { guard } })}
        />
      </SubField>
    </>
  );
}

function EntrySettings({ settings: { entry }, save, platforms }: InteractionSettingsProps) {
  const entryEvent = capabilityAvailability(platforms, '进场事件', 'entry');
  const viewerProfile = capabilityAvailability(platforms, '观众主页', 'viewerProfile');
  const entryGuard = capabilityAvailability(platforms, '进场大航海条件', 'entry', 'guard');
  const badge = capabilityAvailability(platforms, '进场粉丝牌等级条件', 'entry', 'badgeLevel');
  const pay = capabilityAvailability(platforms, '进场荣耀 / 财富等级条件', 'entry', 'payLevel');

  return (
    <>
      <RuleRow
        id="rule-entry"
        label="进场分析"
        description={`满足任一条件的观众进场时，结合记忆、弹幕和可用的主页资料判断是否值得互动。同一观众每场一次。${viewerProfile.notice ?? ''}`}
        availability={entryEvent}
        checked={entry.enabled}
        onCheckedChange={enabled => save({ entry: { enabled } })}
      />
      <SubField id="rule-entry-memory" label="有记忆的观众">
        <Switch
          id="rule-entry-memory"
          checked={entry.withMemory && !entryEvent.disabled}
          disabled={!entry.enabled || entryEvent.disabled}
          onCheckedChange={withMemory => save({ entry: { withMemory } })}
        />
      </SubField>
      <SubField id="rule-entry-guard" label="大航海成员" notice={entryGuard.notice}>
        <Switch
          id="rule-entry-guard"
          checked={entry.guard && !entryGuard.disabled}
          disabled={!entry.enabled || entryGuard.disabled}
          aria-describedby={entryGuard.notice ? 'rule-entry-guard-capability' : undefined}
          onCheckedChange={guard => save({ entry: { guard } })}
        />
      </SubField>
      <SubField
        id="rule-entry-badge"
        label="粉丝牌 / 粉丝团等级不低于（0 关闭）"
        notice={badge.notice}
      >
        <NumberSetting
          key={entry.minBadgeLevel}
          id="rule-entry-badge"
          descriptionId={badge.notice ? 'rule-entry-badge-capability' : undefined}
          value={entry.minBadgeLevel}
          min={0}
          max={40}
          disabled={!entry.enabled || badge.disabled}
          onCommit={minBadgeLevel => save({ entry: { minBadgeLevel } })}
        />
      </SubField>
      <SubField id="rule-entry-pay" label="荣耀 / 财富等级不低于（0 关闭）" notice={pay.notice}>
        <NumberSetting
          key={entry.minPayLevel}
          id="rule-entry-pay"
          descriptionId={pay.notice ? 'rule-entry-pay-capability' : undefined}
          value={entry.minPayLevel}
          min={0}
          max={80}
          disabled={!entry.enabled || pay.disabled}
          onCommit={minPayLevel => save({ entry: { minPayLevel } })}
        />
      </SubField>
    </>
  );
}

function HeatSettings({
  settings,
  save,
  availability,
}: {
  settings: Settings;
  save: Save;
  availability: Availability;
}) {
  const { heat } = settings;
  const update = (heat: NonNullable<AssistantSettingsUpdate['heat']>) => save({ heat });
  const disabled = !heat.enabled || availability.disabled;

  return (
    <>
      <RuleRow
        id="rule-heat"
        label="热度变化"
        description="刚结束的一分钟弹幕量相对之前平均值突增或下滑时，提醒顺势展开或提前换话题"
        availability={availability}
        checked={heat.enabled}
        onCheckedChange={enabled => update({ enabled })}
      />
      <SubField id="rule-heat-window" label="对比之前的分钟数">
        <NumberSetting
          key={heat.windowMinutes}
          id="rule-heat-window"
          value={heat.windowMinutes}
          min={3}
          max={30}
          disabled={disabled}
          onCommit={windowMinutes => update({ windowMinutes })}
        />
      </SubField>
      <SubField id="rule-heat-spike" label="突增倍数">
        <NumberSetting
          key={heat.spikeRatio}
          id="rule-heat-spike"
          value={heat.spikeRatio}
          min={1.2}
          max={10}
          step={0.1}
          disabled={disabled}
          onCommit={spikeRatio => update({ spikeRatio })}
        />
      </SubField>
      <SubField id="rule-heat-drop" label="下滑比例">
        <NumberSetting
          key={heat.dropRatio}
          id="rule-heat-drop"
          value={heat.dropRatio}
          min={0}
          max={0.9}
          step={0.05}
          disabled={disabled}
          onCommit={dropRatio => update({ dropRatio })}
        />
      </SubField>
      <SubField id="rule-heat-min" label="平均每分钟至少多少条才判断">
        <NumberSetting
          key={heat.minPerMinute}
          id="rule-heat-min"
          value={heat.minPerMinute}
          min={1}
          max={1000}
          disabled={disabled}
          onCommit={minPerMinute => update({ minPerMinute })}
        />
      </SubField>
      <SubField id="rule-heat-cooldown" label="两次热度提醒的间隔（分钟）">
        <NumberSetting
          key={heat.cooldownMinutes}
          id="rule-heat-cooldown"
          value={heat.cooldownMinutes}
          min={1}
          max={60}
          disabled={disabled}
          onCommit={cooldownMinutes => update({ cooldownMinutes })}
        />
      </SubField>
    </>
  );
}

export function AssistantSettingsPanel() {
  const { query, save } = useAssistantSettings();
  const capabilities = useQuery(capabilitiesQuery);
  const rooms = useRooms();
  const settings = query.data;

  const platforms = capabilities.data?.filter(platform =>
    rooms.data?.some(room => room.platform === platform.id),
  );

  const error = query.error ?? capabilities.error ?? rooms.error;

  if (!settings || !platforms || !rooms.data) {
    return (
      <p role={error ? 'alert' : 'status'} className="text-muted-foreground text-sm">
        {error?.message ?? '正在加载…'}
      </p>
    );
  }

  return (
    <AssistantSettingsCard
      settings={settings}
      save={save.mutate}
      platforms={platforms}
      error={save.error}
      saving={save.isPending}
    />
  );
}

function AssistantSettingsCard({
  settings,
  save,
  platforms,
  error,
  saving,
}: InteractionSettingsProps & { error: Error | null; saving: boolean }) {
  const { id, name } = useWorkspace();
  const { silence, memoryViewers, keywords, periodic, liveStart, liveEnd, welcome } = settings;
  const danmaku = capabilityAvailability(platforms, '弹幕', 'danmaku');
  const welcomeEvent = capabilityAvailability(platforms, '新观众欢迎', 'danmaku', 'welcome');
  const interactionProps = { settings, save, platforms };

  return (
    <Card>
      <CardHeader>
        <CardTitle>直播助手</CardTitle>
        <CardDescription>当前工作区 · {name}</CardDescription>
        <CardAction>
          <AssistantSettingsFiles key={id} saving={saving} />
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-5">
        <RuleRow
          id="rule-voice-inject"
          label="注入语音转写"
          description="把新识别的句子作为「主播语音」加到本工作区的助手上下文"
          checked={settings.voice.inject}
          onCheckedChange={inject => save({ voice: { inject } })}
        />
        <RuleRow
          id="rule-voice-think"
          label="句尾自动思考"
          description="说话结束后启动一轮思考。关闭转写注入时，助手会根据已有上下文和新弹幕思考"
          checked={settings.voice.autoThink}
          onCheckedChange={autoThink => save({ voice: { autoThink } })}
        />
        {!platforms.length && (
          <p className="text-muted-foreground text-sm">绑定直播间后可以配置对应的提醒。</p>
        )}
        <RuleRow
          id="rule-live-start"
          label="开播话题推荐"
          description="点击「开播」后结合记忆、待办、历史场次和平台热门，推荐本场可以聊的话题"
          availability={danmaku}
          checked={liveStart.enabled}
          onCheckedChange={enabled => save({ liveStart: { enabled } })}
        />
        <RuleRow
          id="rule-live-end"
          label="下播复盘"
          description="点击「下播」后总结本场弹幕走势、活跃观众、亮点和待办，并给下一场建议；之后本场转为普通会话"
          availability={danmaku}
          checked={liveEnd.enabled}
          onCheckedChange={enabled => save({ liveEnd: { enabled } })}
        />
        <GiftSettings {...interactionProps} />
        <EntrySettings {...interactionProps} />
        <RuleRow
          id="rule-welcome"
          label="新观众欢迎"
          description="之前没有弹幕和记忆的观众第一次发言时，给出欢迎并接住话题的回应"
          availability={welcomeEvent}
          checked={welcome.enabled}
          onCheckedChange={enabled => save({ welcome: { enabled } })}
        />
        <HeatSettings settings={settings} save={save} availability={danmaku} />
        <RuleRow
          id="rule-silence"
          label="冷场提醒"
          description="直播中连续一段时间没有新弹幕时，给出接话或暖场的建议；未开播时不提醒（秒）"
          availability={danmaku}
          checked={silence.enabled}
          onCheckedChange={enabled => save({ silence: { enabled } })}
        >
          <NumberSetting
            key={silence.seconds}
            id="rule-silence-seconds"
            value={silence.seconds}
            min={30}
            max={1800}
            disabled={!silence.enabled || danmaku.disabled}
            onCommit={seconds => save({ silence: { seconds } })}
          />
        </RuleRow>
        <RuleRow
          id="rule-viewers"
          label="记忆观众发言"
          description="有记忆的观众发弹幕时，提醒主播并给出回应建议（同一观众的提醒间隔，分钟）"
          availability={danmaku}
          checked={memoryViewers.enabled}
          onCheckedChange={enabled => save({ memoryViewers: { enabled } })}
        >
          <NumberSetting
            key={memoryViewers.cooldownMinutes}
            id="rule-viewers-cooldown"
            value={memoryViewers.cooldownMinutes}
            min={1}
            max={240}
            disabled={!memoryViewers.enabled || danmaku.disabled}
            onCommit={cooldownMinutes => save({ memoryViewers: { cooldownMinutes } })}
          />
        </RuleRow>
        <RuleRow
          id="rule-keywords"
          label="关注词"
          description="弹幕包含下列词语时提醒，用逗号分隔"
          availability={danmaku}
          checked={keywords.enabled}
          onCheckedChange={enabled => save({ keywords: { enabled } })}
        />
        <Input
          key={JSON.stringify(keywords.words)}
          aria-label="关注词"
          placeholder="例如：抽奖，上舰，下播"
          disabled={!keywords.enabled || danmaku.disabled}
          defaultValue={keywords.words.join('，')}
          onBlur={event => {
            if (event.target.value === keywords.words.join('，')) {
              return;
            }

            const words = [
              ...new Set(
                event.target.value
                  .split(/[,，、\s]+/)
                  .map(word => word.trim())
                  .filter(Boolean),
              ),
            ].slice(0, 50);

            if (JSON.stringify(words) !== JSON.stringify(keywords.words)) {
              save({ keywords: { words } });
            }
          }}
        />
        <RuleRow
          id="rule-periodic"
          label="定时分析"
          description="每隔一段时间总结弹幕关注点并给出建议（分钟）"
          availability={danmaku}
          checked={periodic.enabled}
          onCheckedChange={enabled => save({ periodic: { enabled } })}
        >
          <NumberSetting
            key={periodic.minutes}
            id="rule-periodic-minutes"
            value={periodic.minutes}
            min={1}
            max={60}
            disabled={!periodic.enabled || danmaku.disabled}
            onCommit={minutes => save({ periodic: { minutes } })}
          />
        </RuleRow>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="rule-periodic-min">定时分析的最少弹幕数</FieldLabel>
            <FieldDescription>一个周期内新弹幕少于这个数时跳过分析</FieldDescription>
          </FieldContent>
          <NumberSetting
            key={periodic.minMessages}
            id="rule-periodic-min"
            value={periodic.minMessages}
            min={1}
            max={500}
            disabled={!periodic.enabled || danmaku.disabled}
            onCommit={minMessages => save({ periodic: { minMessages } })}
          />
        </Field>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="rule-cooldown">提醒间隔</FieldLabel>
            <FieldDescription>两次提醒之间至少间隔的秒数，避免打扰</FieldDescription>
          </FieldContent>
          <NumberSetting
            key={settings.cooldownSeconds}
            id="rule-cooldown"
            value={settings.cooldownSeconds}
            min={15}
            max={3600}
            disabled={danmaku.disabled}
            onCommit={cooldownSeconds => save({ cooldownSeconds })}
          />
        </Field>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
