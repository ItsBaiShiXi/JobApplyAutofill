// 申请表嵌在公司官网的 iframe 里时，iframe 被撑得和内容一样高，页面滚的是外面那一层：里面 position: fixed 的东西
// 钉在 iframe 上，不跟着滚，滑到表单就看不见按钮和面板了。
// 别的网站的 iframe 读不到外面的滚动位置，但 IntersectionObserver 会告诉里面的元素自己露出来的是哪一块。
// 露出多少不变时它不通知（很高的 iframe 滚到中间就是这样），所以隔一会儿重新观察一次，每次都会给当下的位置。

import type { OverlayEnv } from './dom';

const CHECK_EVERY_MS = 250;

/**
 * probe：铺满整个 iframe 的看不见的元素。露出来的那一块写进 root 的 --visible-top、--visible-height，位置由 CSS 定。
 * 返回停下来的函数
 */
export function followVisible(env: OverlayEnv, root: HTMLElement, probe: HTMLElement): () => void {
  const view = root.ownerDocument.defaultView;
  if (!view || !('IntersectionObserver' in view)) return () => undefined; // jsdom
  let stopped = false;
  let shown = '';
  const observer = new view.IntersectionObserver((entries) => {
    const rect = entries.at(-1)?.intersectionRect;
    if (!rect || rect.height === 0) return; // 整个滑出去了：留在原来的地方
    const [top, height] = [Math.round(rect.top), Math.round(rect.height)];
    if (shown === `${top} ${height}`) return;
    shown = `${top} ${height}`;
    root.style.setProperty('--visible-top', `${top}px`);
    root.style.setProperty('--visible-height', `${height}px`);
  });
  const check = () => {
    if (stopped) return;
    observer.unobserve(probe);
    observer.observe(probe);
    env.setTimeout(check, CHECK_EVERY_MS);
  };
  const stop = () => {
    stopped = true;
    observer.disconnect();
  };
  env.signal.addEventListener('abort', stop, { once: true });
  check();
  return stop;
}
