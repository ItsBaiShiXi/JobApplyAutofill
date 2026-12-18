// 等页面变化。content script 里调用时传 ctx.signal：扩展重新加载、旧脚本失效时，
// 等待会被取消，定时器和 MutationObserver 一并清掉，不会留下继续运行的旧代码。

export type WaitOptions = {
  timeout?: number; // 毫秒，默认 8000
  root?: Node; // 观察的范围，默认整个 document
  signal?: AbortSignal;
  what?: string; // 超时报错时说明在等什么
  interval?: number; // 另外每隔多少毫秒复查一次：条件和时间有关、页面可能一直不变时用
};

/** check 返回真值就结束，并把这个值交出去；超时、取消或 check 抛错时 reject */
export function waitFor<T>(check: () => T | null | undefined | false, options: WaitOptions = {}): Promise<T> {
  const { timeout = 8000, root = document, signal, what = 'condition', interval } = options;
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let observer: MutationObserver | undefined;
    const finish = (settle: () => void) => {
      observer?.disconnect();
      clearTimeout(timer);
      clearInterval(poll);
      signal?.removeEventListener('abort', onAbort);
      settle();
    };
    const onAbort = () => finish(() => reject(signal?.reason));
    const test = (): boolean => {
      try {
        const value = check();
        if (value) {
          finish(() => resolve(value));
          return true;
        }
      } catch (err) {
        finish(() => reject(err));
        return true;
      }
      return false;
    };

    if (test()) return;
    observer = new MutationObserver(() => void test());
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    timer = setTimeout(
      () => finish(() => reject(new Error(`[autofill] timed out after ${timeout} ms waiting for ${what}`))),
      timeout,
    );
    if (interval) poll = setInterval(() => void test(), interval);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function waitForSelector<E extends Element = Element>(selector: string, options: WaitOptions = {}): Promise<E> {
  const scope = options.root ?? document;
  const query = () => (scope instanceof Document || scope instanceof Element ? scope.querySelector<E>(selector) : null);
  return waitFor(query, { what: selector, ...options });
}

/** 固定等一会儿（例如等 ATS 解析简历），可以被 signal 取消 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
