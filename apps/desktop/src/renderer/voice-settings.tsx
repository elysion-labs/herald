import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mic } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import type { VoiceSettings } from '../shared/voice-settings.ts';
import { rpc } from './rpc.ts';

export const voiceSettingsQuery = queryOptions({
  queryKey: ['voice-settings'],
  queryFn: ({ signal }) => rpc.settings.voice(undefined, { signal }),
});

async function listMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();

  return devices.filter(device => device.kind === 'audioinput' && device.deviceId);
}

export function VoiceSettingsPanel() {
  const client = useQueryClient();
  const { data, error } = useQuery(voiceSettingsQuery);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceError, setDeviceError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    const refresh = () => {
      void listMicrophones().then(
        next => {
          if (!controller.signal.aborted) {
            setDevices(next);
          }
        },
        () => {
          if (!controller.signal.aborted) {
            setDeviceError('无法读取麦克风列表');
          }
        },
      );
    };

    refresh();
    navigator.mediaDevices?.addEventListener('devicechange', refresh, {
      signal: controller.signal,
    });

    return () => controller.abort();
  }, []);

  const authorize = useMutation({
    async mutationFn() {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });

      try {
        return await listMicrophones();
      } finally {
        stream.getTracks().forEach(track => track.stop());
      }
    },
    onSuccess(next) {
      setDevices(next);
      setDeviceError('');
    },
    onError(error) {
      setDeviceError(
        error.name === 'NotFoundError' ? '未找到麦克风' : '无法访问麦克风，请检查系统的麦克风权限',
      );
    },
  });

  const save = useMutation({
    mutationFn: (input: Partial<VoiceSettings>) => rpc.settings.saveVoice(input),
    onSuccess: saved => client.setQueryData(voiceSettingsQuery.queryKey, saved),
  });

  const microphones = devices.filter(
    device => !['default', 'communications'].includes(device.deviceId),
  );

  const isUnavailable =
    data &&
    data.deviceId !== 'default' &&
    !microphones.some(device => device.deviceId === data.deviceId);

  return (
    <Card>
      <CardHeader>
        <CardTitle>语音转写</CardTitle>
        <CardDescription>麦克风设置适用于所有工作区。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {data ? (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="voice-microphone">输入音源</FieldLabel>
              <FieldDescription>允许访问后可查看麦克风名称。</FieldDescription>
            </FieldContent>
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              <Select
                value={data.deviceId}
                disabled={save.isPending}
                onValueChange={deviceId => save.mutate({ deviceId })}
              >
                <SelectTrigger id="voice-microphone" className="max-w-60">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  <SelectItem value="default">系统默认</SelectItem>
                  {isUnavailable && (
                    <SelectItem value={data.deviceId} disabled>
                      已选设备不可用
                    </SelectItem>
                  )}
                  {microphones.map((device, index) => (
                    <SelectItem key={device.deviceId} value={device.deviceId}>
                      {device.label || `麦克风 ${index + 1}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                disabled={authorize.isPending}
                onClick={() => authorize.mutate()}
              >
                <Mic data-icon="inline-start" />
                查看设备
              </Button>
            </div>
          </Field>
        ) : (
          <p role={error ? 'alert' : 'status'} className="text-muted-foreground text-sm">
            {error?.message ?? '正在加载…'}
          </p>
        )}
        {(deviceError || save.error) && (
          <p role="alert" className="text-destructive text-sm">
            {deviceError || save.error?.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
