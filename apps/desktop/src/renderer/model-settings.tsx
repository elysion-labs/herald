import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { modelApis } from '../shared/model-settings.ts';
import type { CustomModel, CustomProvider } from '../shared/model-settings.ts';
import { dialogOrigin } from './dialog-origin.ts';
import { rpc } from './rpc.ts';
import { SearchableSelect } from './searchable-select.tsx';

export const modelCatalogQuery = { queryKey: ['model-catalog'], queryFn: () => rpc.models.state() };
type Catalog = Awaited<ReturnType<typeof rpc.models.state>>;
type ConfiguredProvider = Catalog['custom'][number];

const apiLabels: Record<CustomProvider['api'], string> = {
  'openai-completions': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-generative-ai': 'Google Generative AI',
};

type DialogTarget =
  | { kind: 'new' }
  | { kind: 'preset'; id: string }
  | { kind: 'custom'; provider: ConfiguredProvider };

interface ProviderEntry {
  key: string;
  name: string;
  detail: string;
  custom: boolean;
  target: DialogTarget;
}

function host(baseUrl: string) {
  return URL.canParse(baseUrl) ? new URL(baseUrl).host : baseUrl;
}

/** 已配置的供应商：有凭证的内置供应商，以及全部自定义供应商。 */
function configuredEntries(state: Catalog): ProviderEntry[] {
  const presets = state.providers
    .filter(item => !item.isCustom && (item.hasSavedKey || item.hasPiAuth))
    .map((item): ProviderEntry => ({
      key: `preset:${item.id}`,
      name: item.name || item.id,
      detail: `${item.models.length} 个模型 · ${item.hasSavedKey ? '本地密钥' : 'Pi 凭证'}`,
      custom: false,
      target: { kind: 'preset', id: item.id },
    }));

  const custom = state.custom.map((item): ProviderEntry => ({
    key: `custom:${item.id}`,
    name: item.name,
    detail: `${host(item.baseUrl)} · ${item.models.length} 个模型 · ${item.hasSavedKey ? '本地密钥' : '无密钥'}`,
    custom: true,
    target: { kind: 'custom', provider: item },
  }));

  return [...presets, ...custom];
}

export function ModelSettings() {
  const catalog = useQuery(modelCatalogQuery);
  const [target, setTarget] = useState<DialogTarget>();
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<CSSProperties>();
  /** 每次打开都换一个 key，让表单从空白或最新数据开始。 */
  const [opened, setOpened] = useState(0);

  function show(next: DialogTarget, trigger: HTMLElement) {
    setOpened(count => count + 1);
    setOrigin(dialogOrigin(trigger));
    setTarget(next);
    setOpen(true);
  }

  return (
    <Card aria-labelledby="model-settings-heading">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle id="model-settings-heading">模型供应商</CardTitle>
        <Button
          size="sm"
          variant="outline"
          disabled={!catalog.data}
          onClick={event => show({ kind: 'new' }, event.currentTarget)}
        >
          <Plus data-icon="inline-start" />
          添加供应商
        </Button>
      </CardHeader>
      <CardContent>
        {catalog.data ? (
          <ProviderList
            entries={configuredEntries(catalog.data)}
            onEdit={(entry, trigger) => show(entry.target, trigger)}
          />
        ) : (
          <p role={catalog.isError ? 'alert' : 'status'} className="text-muted-foreground text-sm">
            {catalog.isError ? catalog.error.message : '正在加载模型目录…'}
          </p>
        )}
      </CardContent>
      {catalog.data && target && (
        <ProviderDialog
          key={opened}
          state={catalog.data}
          target={target}
          open={open}
          origin={origin}
          onOpenChange={setOpen}
        />
      )}
    </Card>
  );
}

function ProviderList({
  entries,
  onEdit,
}: {
  entries: ProviderEntry[];
  onEdit: (entry: ProviderEntry, trigger: HTMLElement) => void;
}) {
  if (!entries.length) {
    return (
      <p className="text-muted-foreground text-sm">
        还没有配置模型供应商。点击“添加供应商”填入 API Key，或接入自定义 API。
      </p>
    );
  }

  return (
    <ul className="divide-border grid divide-y" aria-label="已配置的模型供应商">
      {entries.map(entry => (
        <li key={entry.key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm font-medium">
              <span className="truncate">{entry.name}</span>
              <Badge variant="secondary" className="shrink-0">
                {entry.custom ? '自定义' : '内置'}
              </Badge>
            </p>
            <p className="text-muted-foreground truncate text-xs">{entry.detail}</p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`编辑${entry.name}`}
            onClick={event => onEdit(entry, event.currentTarget)}
          >
            <Pencil data-icon="inline-start" />
            编辑
          </Button>
        </li>
      ))}
    </ul>
  );
}

function dialogTitle(target: DialogTarget, presetName?: string) {
  if (target.kind === 'new') {
    return '添加供应商';
  }

  return target.kind === 'custom' ? target.provider.name : (presetName ?? target.id);
}

function ProviderDialog({
  state,
  target,
  open,
  origin,
  onOpenChange,
}: {
  state: Catalog;
  target: DialogTarget;
  open: boolean;
  origin?: CSSProperties;
  onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  const presets = state.providers.filter(item => !item.isCustom);
  const preset = target.kind === 'preset' ? presets.find(item => item.id === target.id) : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="login-dialog max-h-[85vh] overflow-y-auto sm:max-w-xl"
        style={origin}
      >
        <DialogHeader>
          <DialogTitle>{dialogTitle(target, preset?.name)}</DialogTitle>
          <DialogDescription>
            {target.kind === 'custom'
              ? '修改地址、密钥和模型目录。'
              : '填入 API Key 后，就能在聊天输入框选择这个供应商的模型。'}
          </DialogDescription>
        </DialogHeader>
        {target.kind === 'new' && (
          <Tabs defaultValue="preset">
            <TabsList className="w-full">
              <TabsTrigger value="preset">内置供应商</TabsTrigger>
              <TabsTrigger value="custom">自定义 API</TabsTrigger>
            </TabsList>
            <TabsContent value="preset" className="pt-4">
              <PresetKeys providers={presets} onSaved={close} />
            </TabsContent>
            <TabsContent value="custom" className="pt-4">
              <CustomProviderForm onCreated={close} />
            </TabsContent>
          </Tabs>
        )}
        {target.kind === 'preset' && (
          <PresetKeys providers={presets} fixedId={target.id} onSaved={close} />
        )}
        {target.kind === 'custom' && (
          <CustomProviderForm
            key={target.provider.id}
            existing={target.provider}
            onCreated={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PresetKeys({
  providers,
  fixedId,
  onSaved,
}: {
  providers: Catalog['providers'];
  /** 编辑已配置的供应商时固定选中，不再显示供应商选择。 */
  fixedId?: string;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const [providerId, setProviderId] = useState(fixedId ?? '');
  const [apiKey, setApiKey] = useState('');
  const provider = providers.find(item => item.id === providerId);

  const save = useMutation({
    mutationFn: (clearKey: boolean) =>
      rpc.models.saveKey({
        provider: providerId,
        apiKey: clearKey ? undefined : apiKey.trim(),
        clearKey,
      }),
    async onSuccess() {
      setApiKey('');
      await client.invalidateQueries({ queryKey: modelCatalogQuery.queryKey });
      onSaved();
    },
  });

  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        save.mutate(false);
      }}
    >
      <FieldGroup className="gap-4">
        {!fixedId && (
          <Field>
            <FieldLabel htmlFor="model-provider">供应商</FieldLabel>
            <SearchableSelect
              id="model-provider"
              value={providerId}
              placeholder="选择模型供应商"
              searchPlaceholder="搜索供应商"
              emptyText="没有匹配的供应商"
              options={providers.map(item => ({
                value: item.id,
                label: item.name || item.id,
                keywords: [item.id],
              }))}
              onChange={id => {
                setProviderId(id);
                setApiKey('');
                save.reset();
              }}
            />
          </Field>
        )}
        {provider && (
          <Field>
            <FieldLabel htmlFor="preset-api-key">API Key</FieldLabel>
            <Input
              id="preset-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={event => setApiKey(event.target.value)}
            />
            {(provider.hasSavedKey || provider.hasPiAuth) && (
              <FieldDescription>
                {provider.hasSavedKey ? '已保存本地密钥，填入新的会覆盖。' : '已有 Pi 凭证。'}
              </FieldDescription>
            )}
          </Field>
        )}
        {save.isError && <FieldError>{save.error.message}</FieldError>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {provider?.hasSavedKey && (
            <Button
              variant="ghost"
              type="button"
              className="text-destructive hover:text-destructive mr-auto"
              disabled={save.isPending}
              onClick={() => save.mutate(true)}
            >
              清除本地密钥
            </Button>
          )}
          <Button type="submit" disabled={!providerId || !apiKey.trim() || save.isPending}>
            保存凭证
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

const defaultModel = {
  id: '',
  name: '',
  contextWindow: 32768,
  maxTokens: 4096,
  reasoning: false,
  images: false,
};

type ModelDraft = CustomModel & { key: string };
type ProviderFields = Omit<CustomProvider, 'models'>;

/** 模型发现结果归属的服务：供应商 ID、地址和协议任一变化即视为另一个服务。 */
function serviceKey({ id, baseUrl, api }: ProviderFields) {
  return JSON.stringify([id, baseUrl, api]);
}

function CustomProviderForm({
  existing,
  onCreated,
}: {
  existing?: ConfiguredProvider;
  onCreated: (id: string) => void;
}) {
  const client = useQueryClient();

  const [fields, setFields] = useState<ProviderFields>(
    () => existing ?? { id: '', name: '', baseUrl: '', api: 'openai-completions' },
  );

  const [models, setModels] = useState<ModelDraft[]>(
    () => existing?.models.map(model => ({ ...model, key: crypto.randomUUID() })) ?? [],
  );

  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  /** 表单当前指向的服务，在事件中同步更新，供迟到的发现响应核对归属。 */
  const service = useRef(serviceKey(fields));
  const savedKey = Boolean(existing?.hasSavedKey && existing.baseUrl === fields.baseUrl);
  const credentials = { apiKey: apiKey.trim() || undefined, clearKey };

  const save = useMutation({
    mutationFn: () =>
      rpc.models.saveCustom({
        editing: Boolean(existing),
        provider: {
          ...fields,
          models: models.map(({ key: _key, ...model }) => ({
            ...model,
            name: model.name.trim() || model.id.trim(),
          })),
        },
        ...credentials,
      }),
    async onSuccess() {
      setApiKey('');
      setClearKey(false);
      await client.invalidateQueries({ queryKey: modelCatalogQuery.queryKey });
      onCreated(fields.id);
    },
  });

  const discover = useMutation({
    mutationFn: (request: ProviderFields) => rpc.models.discover({ ...request, ...credentials }),
    onSuccess(found, request) {
      // 请求期间改了服务参数时丢弃旧响应，避免把 A 的模型配给 B。
      if (serviceKey(request) !== service.current) {
        return;
      }

      setModels(previous => {
        const byId = new Map(previous.map(item => [item.id, item]));

        for (const model of found) {
          if (!byId.has(model.id)) {
            byId.set(model.id, { ...defaultModel, ...model, key: crypto.randomUUID() });
          }
        }

        return Array.from(byId.values());
      });
    },
  });

  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <ProviderFormFields
          fields={fields}
          existing={Boolean(existing)}
          onChange={value => {
            if (fields.baseUrl !== value.baseUrl) {
              setApiKey('');
              setClearKey(false);
            }

            const next = serviceKey(value);

            if (next !== service.current) {
              service.current = next;
              // 旧请求仍在进行时允许立即对新服务重新获取，旧响应到达后会被丢弃。
              discover.reset();
            }

            setFields(value);
          }}
        />
        <Field>
          <FieldLabel htmlFor="custom-api-key">API Key</FieldLabel>
          <Input
            id="custom-api-key"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={event => {
              setApiKey(event.target.value);
              setClearKey(false);
            }}
          />
          {savedKey && (
            <FieldLabel>
              <input
                type="checkbox"
                checked={clearKey}
                onChange={event => {
                  setClearKey(event.target.checked);
                  setApiKey('');
                }}
              />
              清除已保存的密钥
            </FieldLabel>
          )}
        </Field>
        <Separator />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">模型目录</h3>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!fields.id || !URL.canParse(fields.baseUrl) || discover.isPending}
            onClick={() => discover.mutate(fields)}
          >
            {discover.isPending ? '正在获取…' : '获取可用模型'}
          </Button>
        </div>
        {models.length === 0 && (
          <p className="text-muted-foreground text-sm">添加模型后即可在聊天输入框选择。</p>
        )}
        {models.map(model => (
          <CatalogModelRow
            key={model.key}
            model={model}
            onChange={next =>
              setModels(all => all.map(item => (item.key === next.key ? next : item)))
            }
            onRemove={() => setModels(all => all.filter(item => item.key !== model.key))}
          />
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setModels(all => [...all, { ...defaultModel, key: crypto.randomUUID() }])
            }
          >
            <Plus data-icon="inline-start" />
            添加模型
          </Button>
        </div>
        <FieldError>{(save.error ?? discover.error)?.message}</FieldError>
        <ProviderSaveFooter
          existing={existing}
          pending={save.isPending}
          saved={save.isSuccess}
          onRemoved={() => onCreated(fields.id)}
        />
      </FieldGroup>
    </form>
  );
}

function ProviderSaveFooter({
  existing,
  pending,
  saved,
  onRemoved,
}: {
  existing?: ConfiguredProvider;
  pending: boolean;
  saved: boolean;
  onRemoved: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2">
      {existing && <RemoveProviderButton id={existing.id} onRemoved={onRemoved} />}
      {saved && (
        <span role="status" className="text-muted-foreground text-sm">
          已保存
        </span>
      )}
      <Button type="submit" disabled={pending}>
        {existing ? '保存供应商' : '创建供应商'}
      </Button>
    </div>
  );
}

/** 点两次才删除：第一次变成“确认删除”，3 秒内不点就恢复。 */
function RemoveProviderButton({ id, onRemoved }: { id: string; onRemoved: () => void }) {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) {
      return;
    }

    const timer = setTimeout(() => setConfirming(false), 3000);

    return () => clearTimeout(timer);
  }, [confirming]);

  const remove = useMutation({
    mutationFn: () => rpc.models.removeCustom({ id }),
    async onSuccess() {
      await client.invalidateQueries({ queryKey: modelCatalogQuery.queryKey });
      onRemoved();
    },
  });

  return (
    <div className="mr-auto flex items-center gap-2">
      <Button
        type="button"
        variant={confirming ? 'destructive' : 'ghost'}
        className={confirming ? undefined : 'text-destructive hover:text-destructive'}
        disabled={remove.isPending}
        onClick={() => (confirming ? remove.mutate() : setConfirming(true))}
      >
        <Trash2 data-icon="inline-start" />
        {confirming ? '确认删除' : '删除供应商'}
      </Button>
      {remove.isError && (
        <span role="alert" className="text-destructive text-xs">
          {remove.error.message}
        </span>
      )}
    </div>
  );
}

function ProviderFormFields({
  fields,
  existing,
  onChange,
}: {
  fields: ProviderFields;
  existing: boolean;
  onChange: (fields: ProviderFields) => void;
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="provider-id">Provider ID</FieldLabel>
          <Input
            id="provider-id"
            required
            pattern="[a-z][a-z0-9\-]{0,63}"
            placeholder="acme-gateway"
            value={fields.id}
            disabled={existing}
            onChange={event => onChange({ ...fields, id: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="provider-name">显示名称</FieldLabel>
          <Input
            id="provider-name"
            required
            value={fields.name}
            onChange={event => onChange({ ...fields, name: event.target.value })}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="model-url">API 地址</FieldLabel>
        <Input
          id="model-url"
          required
          type="url"
          placeholder="https://example.com/v1"
          value={fields.baseUrl}
          onChange={event => onChange({ ...fields, baseUrl: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="model-api">API 协议</FieldLabel>
        <Select
          value={fields.api}
          onValueChange={value => {
            const api = modelApis.find(item => item === value);

            if (api) {
              onChange({ ...fields, api });
            }
          }}
        >
          <SelectTrigger id="model-api" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              {modelApis.map(api => (
                <SelectItem key={api} value={api}>
                  {apiLabels[api]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    </>
  );
}

function CatalogModelRow({
  model,
  onChange,
  onRemove,
}: {
  model: ModelDraft;
  onChange: (model: ModelDraft) => void;
  onRemove: () => void;
}) {
  return (
    <Collapsible className="border-border grid gap-3 rounded-xl border p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="模型 ID"
          className="min-w-24 flex-1"
          required
          placeholder="模型 ID"
          value={model.id}
          onChange={event => onChange({ ...model, id: event.target.value })}
        />
        <Input
          aria-label="模型显示名称"
          className="min-w-24 flex-1"
          placeholder="显示名称"
          value={model.name}
          onChange={event => onChange({ ...model, name: event.target.value })}
        />
        <CollapsibleTrigger asChild>
          <Button type="button" size="icon-xs" variant="ghost" aria-label="模型能力">
            <Settings2 />
          </Button>
        </CollapsibleTrigger>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="移除模型"
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </div>
      <CollapsibleContent>
        <div className="grid grid-cols-2 gap-2">
          <Field>
            <FieldLabel htmlFor={`context-${model.key}`}>上下文窗口</FieldLabel>
            <Input
              id={`context-${model.key}`}
              type="number"
              min={1024}
              value={model.contextWindow}
              onChange={event => onChange({ ...model, contextWindow: Number(event.target.value) })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`output-${model.key}`}>最大输出</FieldLabel>
            <Input
              id={`output-${model.key}`}
              type="number"
              min={1}
              value={model.maxTokens}
              onChange={event => onChange({ ...model, maxTokens: Number(event.target.value) })}
            />
          </Field>
          <FieldLabel>
            <input
              type="checkbox"
              checked={model.reasoning}
              onChange={event => onChange({ ...model, reasoning: event.target.checked })}
            />
            支持推理
          </FieldLabel>
          <FieldLabel>
            <input
              type="checkbox"
              checked={model.images}
              onChange={event => onChange({ ...model, images: event.target.checked })}
            />
            支持图片
          </FieldLabel>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
