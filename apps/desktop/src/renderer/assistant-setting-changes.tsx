import { assistantSettingFields } from '@herald/live-assistant/settings';
import type { AssistantSettingChange } from '@herald/live-assistant/settings';

export const giftPaceLabels = { fast: '及时', balanced: '均衡', calm: '省心' };

function formatValue(
  field: AssistantSettingChange['field'],
  value: AssistantSettingChange['before'],
) {
  if (typeof value === 'boolean') {
    return value ? '开启' : '关闭';
  }

  if (Array.isArray(value)) {
    return value.length ? value.join('、') : '无';
  }

  if (field === 'gifts.pace' && (value === 'fast' || value === 'balanced' || value === 'calm')) {
    return giftPaceLabels[value];
  }

  return String(value);
}

export function AssistantSettingChanges({
  changes,
}: {
  changes: readonly AssistantSettingChange[];
}) {
  return (
    <dl className="divide-border divide-y text-sm">
      {changes.map(({ field, before, after }) => (
        <div key={field} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 py-2">
          <dt>{assistantSettingFields[field].label}</dt>
          <dd className="min-w-0 text-right wrap-anywhere">
            <span className="text-muted-foreground">{formatValue(field, before)}</span>
            <span className="mx-1.5" aria-label="变为">
              →
            </span>
            <span>{formatValue(field, after)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
