import { afterEach, expect, it, vi } from 'vite-plus/test';

import { keepSubscribed } from './subscription.ts';

afterEach(() => vi.useRealTimers());

it('reports a dropped subscription and resubscribes with backoff', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const states: string[] = [];
  let attempts = 0;

  const done = keepSubscribed({
    signal: controller.signal,
    async run(connected) {
      attempts += 1;

      if (attempts === 2) {
        throw new Error('网络中断');
      }

      connected();

      if (attempts === 3) {
        // 第三次保持在线，直到被中止。
        await new Promise(resolve => {
          controller.signal.addEventListener('abort', resolve);
        });
      }
    },
    onConnected: () => states.push('connected'),
    onDisconnected: error => states.push(`lost:${(error as Error).message}`),
  });

  await vi.advanceTimersByTimeAsync(0);
  // 第一次连上后流意外结束。
  expect(states).toEqual(['connected', 'lost:订阅已结束']);

  await vi.advanceTimersByTimeAsync(1000);
  expect(states).toEqual(['connected', 'lost:订阅已结束', 'lost:网络中断']);

  // 连接失败后退避加长，到时才再次订阅。
  await vi.advanceTimersByTimeAsync(1999);
  expect(attempts).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(attempts).toBe(3);
  expect(states.at(-1)).toBe('connected');

  controller.abort();
  await done;
  expect(states.at(-1)).toBe('connected');
});

it('stops without reporting when aborted while waiting to retry', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const onDisconnected = vi.fn();
  const run = vi.fn(() => Promise.reject(new Error('down')));

  const done = keepSubscribed({ signal: controller.signal, run, onConnected() {}, onDisconnected });
  await vi.advanceTimersByTimeAsync(0);
  controller.abort();
  await done;

  expect(run).toHaveBeenCalledTimes(1);
  expect(onDisconnected).toHaveBeenCalledTimes(1);
});
