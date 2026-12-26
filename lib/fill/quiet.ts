// 自动 Fill 之前等页面消停：页面自己的 React 水合失败时会把整页重画一遍（Anthropic 的 Greenhouse 页面每次都这样），
// 那之前填的都会丢。等页面加载完、并且一段时间没有增删元素；一直在动的页面最多等 max。

import type { OverlayEnv } from '@/lib/overlay/dom';

export const QUIET_MS = 1200;
export const QUIET_MAX_MS = 10_000;

export function waitForQuiet(env: Pick<OverlayEnv, 'signal' | 'setTimeout'>, doc: Document, quiet = QUIET_MS, max = QUIET_MAX_MS): Promise<void> {
  return new Promise((resolve) => {
    let last = Date.now();
    const started = last;
    const observer = new MutationObserver(() => {
      last = Date.now();
    });
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    env.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    const check = () => {
      const now = Date.now();
      if (now - started >= max || (doc.readyState === 'complete' && now - last >= quiet)) {
        observer.disconnect();
        resolve();
        return;
      }
      env.setTimeout(check, 100);
    };
    env.setTimeout(check, 100);
  });
}
