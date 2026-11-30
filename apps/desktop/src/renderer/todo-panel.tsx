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
    <li>
      <button
        type="button"
        className="todo-item"
        data-done={done || undefined}
        aria-label={done ? `撤销完成：${record.fact}` : `标记完成：${record.fact}`}
        title={done ? '撤销完成' : '标记完成'}
        disabled={busy}
        onClick={onToggle}
      >
        <span className="todo-check" aria-hidden="true">
          {done ? <CircleCheck /> : <Circle />}
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="todo-fact">{record.fact}</span>
          <span className="text-muted-foreground flex min-w-0 items-center gap-2 text-[11px]">
            <TodoOwner record={record} />
            <time dateTime={created.toISOString()} className="shrink-0 tabular-nums">
              {created.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}
            </time>
          </span>
        </span>
        {done && <Undo2 className="todo-undo" aria-hidden="true" />}
      </button>
    </li>
  );
}

function TodoStatus({
  pending,
  error,
  empty,
}: {
  pending: boolean;
  error?: Error | null;
  empty: boolean;
}) {
  if (error) {
    return (
      <p role="alert" className="text-destructive px-2.5 py-2 text-xs">
        {error.message}
      </p>
    );
  }

  if (pending) {
    return (
      <p role="status" className="text-muted-foreground px-2.5 py-2 text-xs">
        正在读取待办…
      </p>
    );
  }

  return empty ? (
    <div className="text-muted-foreground grid justify-items-center gap-1.5 px-3 pt-4 pb-5 text-xs">
      <CircleCheck className="size-5 opacity-60" aria-hidden="true" />
      没有未完成的待办
    </div>
  ) : null;
}

/**
 * 直播中快速处理待办的悬浮面板：列出所有范围里未完成的待办，点一下标记完成。
 * 本次打开期间完成的条目归到「刚完成」，再点一下即可撤销误点。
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
    <section
      id="live-todos"
      className="floating-surface todo-float animate-in fade-in-0 zoom-in-95 slide-in-from-top-2 duration-100"
      aria-label="待办"
    >
      <header className="flex items-center gap-1.5 py-1 pr-1 pl-3">
        <h2 className="text-muted-foreground text-xs font-medium">待办</h2>
        {shown.length > 0 && (
          <span className="text-muted-foreground/70 text-xs tabular-nums">{shown.length}</span>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground ml-auto rounded-md"
          aria-label="隐藏待办"
          title="隐藏待办"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto px-1 pb-1">
        <TodoStatus
          pending={pending && !open.length}
          error={error ?? complete.error}
          empty={!shown.length && !finished.length}
        />
        {shown.length > 0 && (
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
          </ul>
        )}
        {finished.length > 0 && (
          <>
            <h3 className="text-muted-foreground/70 px-2.5 pt-2 pb-1 text-[11px]">刚完成</h3>
            <ul className="grid gap-px">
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
          </>
        )}
      </div>
    </section>
  );
}
