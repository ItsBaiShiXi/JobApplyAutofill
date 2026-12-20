// 浮层（overlay.ts）和 Review（review.ts）共用的小工具：建元素、只认真实点击。

import type { ContentScriptContext } from 'wxt/utils/content-script-context';

/** content script 的 ctx：定时器和事件监听都走它，扩展重新加载后自动清掉 */
export type OverlayEnv = Pick<ContentScriptContext, 'signal' | 'setTimeout' | 'addEventListener'>;

export type Child = Node | string;

export type H = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  ...children: Child[]
) => HTMLElementTagNameMap[K];

/** 在浮层所在的文档里建元素 */
export function createH(ui: Document): H {
  return (tag, attrs = {}, ...children) => {
    const el = ui.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    el.append(...children);
    return el;
  };
}

/**
 * 只响应真实的点击（isTrusted）：Shadow DOM 是 open 的，页面脚本摸得到按钮，
 * 不能让它替我点 Fill 读走 profile，或者替我点 Apply answers
 */
export function onTrustedClick(env: OverlayEnv, el: HTMLElement, handler: () => void): void {
  env.addEventListener(el, 'click', (event: Event) => {
    if (event.isTrusted) handler();
  });
}
