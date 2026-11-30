import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { Circle, CircleCheck, ListTodo, Undo2, X } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { platformLabels, platforms } from '../shared/platforms.ts';
import { PlatformIcon } from './platform-icon.tsx';
import { rpc } from './rpc.ts';
import { useWorkspace, workspaceKey } from './workspace-context.ts';

const scopes = ['shared', ...platforms] as const;
type MemoryRecord = Awaited<ReturnType<typeof rpc.memory.list>>[number];

/** 面板打开时定期刷新：agent 也会通过 memory_complete / memory_remember 改动待办。 */
const refreshInterval = 10_000;

/** 与记忆页共用查询键，两边的改动互相同步。 */
function useTodos(enabled: boolean) {
  const { id: workspaceId } = useWorkspace();

  const groups = useQueries({
    queries: scopes.map(scope => ({
      queryKey: [...workspaceKey(workspaceId), 'memory', scope, ''],
      queryFn: async () => ({ matches: await rpc.memory.list({ workspaceId, scope }) }),
      refetchInterval: enabled ? refreshInterval : false,
    })),
  });

  const todos = groups
    .flatMap(group => group.data?.matches ?? [])
    .filter(record => record.kind === 'todo')
    .sort((left, right) => right.createdAt - left.createdAt);

  return {
    open: todos.filter(record => !record.doneAt),
    error: groups.find(group => group.error)?.error,
    pending: groups.some(group => group.isPending),
  };
}

function useCompleteTodo() {
  const { id: workspaceId } = useWorkspace();
  const client = useQueryClient();

  return useMutation({
    mutationFn: (input: { scope: MemoryRecord['scope']; id: string; done: boolean }) =>
      rpc.memory.complete({ workspaceId, ...input }),
    onSettled: (_data, _error, input) =>
      client.invalidateQueries({ queryKey: [...workspaceKey(workspaceId), 'memory', input.scope] }),
  });
}

/** 对话区右上角的开关，和弹幕栏折叠按钮并排；有未完成待办时显示数量角标。 */
export function TodoToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { open: todos } = useTodos(false);
  const label = open ? '隐藏待办' : '显示待办';

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground relative rounded-lg"
      aria-label={`${label}（${todos.length} 条未完成）`}
      title={label}
      aria-pressed={open}
      aria-controls={open ? 'live-todos' : undefined}
      onClick={onToggle}
    >
      <ListTodo />
      {todos.length > 0 && (
        <span className="todo-count" aria-hidden="true">
          {todos.length > 99 ? '99+' : todos.length}
        </span>
      )}
    </Button>
  );
}

function TodoOwner({ record }: { record: MemoryRecord }) {
  if (record.scope === 'shared' || !record.viewerId) {
    return null;
  }

  return (
    <span
      className="inline-flex min-w-0 items-center gap-1"
      title={`${platformLabels[record.scope]}观众 ${record.viewerId}`}
    >
      <PlatformIcon platform={record.scope} size={12} />
      <span className="truncate tabular-nums">{record.viewerId}</span>
    </span>
  );
}

function TodoItem({
  record,
  done,
  busy,
  onToggle,
}: {
  record: MemoryRecord;
  done: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  const created = new Date(record.createdAt);

  return (
    <li className="todo-item" data-done={done || undefined}>
      <button
        type="button"
        className="todo-check"
        aria-label={done ? `撤销完成：${record.fact}` : `标记完成：${record.fact}`}
        disabled={busy}
        onClick={onToggle}
      >
        {done ? <CircleCheck /> : <Circle />}
      </button>
      <div className="grid min-w-0 gap-0.5">
        <p className="todo-fact text-[13px] leading-snug">{record.fact}</p>
        <p className="text-muted-foreground flex min-w-0 items-center gap-2 text-[11px]">
          <TodoOwner record={record} />
          <time dateTime={created.toISOString()} className="shrink-0 tabular-nums">
            {created.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}
          </time>
        </p>
      </div>
      {done && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label="撤销"
          title="撤销"
          disabled={busy}
          onClick={onToggle}
        >
          <Undo2 />
        </Button>
      )}
    </li>
  );
}

/**
 * 直播中快速处理待办的悬浮面板：列出所有范围里未完成的待办，点一下标记完成。
 * 本次打开期间完成的条目留在列表底部，方便撤销误点。
 */
export function TodoPanel({ onClose }: { onClose: () => void }) {
  const { open, error, pending } = useTodos(true);
  const complete = useCompleteTodo();
  const [finished, setFinished] = useState<MemoryRecord[]>([]);

  const toggle = (record: MemoryRecord, done: boolean) =>
    complete.mutate(
      { scope: record.scope, id: record.id, done },
      {
        onSuccess: () =>
          setFinished(current =>
            done ? [record, ...current] : current.filter(item => item.id !== record.id),
          ),
      },
    );

  const shown = open.filter(record => !finished.some(item => item.id === record.id));

  return (
    <section id="live-todos" className="todo-float" aria-label="待办">
      <header className="border-border flex h-9 shrink-0 items-center gap-2 border-b px-3">
        <ListTodo className="text-muted-foreground size-4" aria-hidden="true" />
        <h2 className="text-[13px] font-medium">待办</h2>
        <span className="text-muted-foreground text-[11px] tabular-nums">{shown.length}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground ml-auto"
          aria-label="隐藏待办"
          title="隐藏待办"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto p-1.5">
        {pending && !open.length && (
          <p role="status" className="text-muted-foreground px-2 py-3 text-xs">
            正在读取待办…
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive px-2 py-3 text-xs">
            {error.message}
          </p>
        )}
        {complete.error && (
          <p role="alert" className="text-destructive px-2 py-1 text-xs">
            {complete.error.message}
          </p>
        )}
        {!pending && !shown.length && !finished.length && (
          <p className="text-muted-foreground px-2 py-3 text-xs">没有未完成的待办</p>
        )}
        <ul className="grid gap-px">
          {shown.map(record => (
            <TodoItem
              key={record.id}
              record={record}
              done={false}
              busy={complete.isPending}
              onToggle={() => toggle(record, true)}
            />
          ))}
          {finished.map(record => (
            <TodoItem
              key={record.id}
              record={record}
              done
              busy={complete.isPending}
              onToggle={() => toggle(record, false)}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}
