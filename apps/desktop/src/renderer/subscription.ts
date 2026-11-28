/** 重订阅的等待时间，依次递增，之后保持最后一项。 */
const retryDelays = [1000, 2000, 5000, 10_000];

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(done, ms);

    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }

    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * 保持一个流式订阅：异常或意外结束时报告断连，退避后重新订阅，直到 signal 中止。
 *
 * run 在订阅建立后调用 connected，退避从头计算并报告已恢复。
 */
export async function keepSubscribed({
  signal,
  run,
  onConnected,
  onDisconnected,
}: {
  signal: AbortSignal;
  run: (connected: () => void) => Promise<void>;
  onConnected: () => void;
  onDisconnected: (error: unknown) => void;
}) {
  let attempt = 0;

  while (!signal.aborted) {
    let failure: unknown;

    try {
      await run(() => {
        attempt = 0;
        onConnected();
      });
      failure = new Error('订阅已结束');
    } catch (error) {
      failure = error;
    }

    if (signal.aborted) {
      return;
    }

    onDisconnected(failure);
    await wait(retryDelays[Math.min(attempt, retryDelays.length - 1)], signal);
    attempt += 1;
  }
}
