// 什么时候自动存页面（PLAN「测试与调试 → 自动存页面」）：不定时，看事件。
//   list：我点开一个下拉 / 搜索列表、或在里面打字让选项变了，列表停下来 0.7 秒后存（Fill 自己点开的不算：只认我刚操作过的，
//         浮层正在点页面的时候也不算）
//   advance：我点 Next / Continue / Submit 的那一下（只听，不点：永远不写自动点击 Submit / Next 的代码），页面换走之前存；
//         浮层忙不忙都存（点的人一定是我）
// Fill 填完之后的那一份由浮层报（OverlayDeps.onReport）。跟上一份一样的由 background 去重。

import type { OverlayEnv } from '@/lib/overlay/dom';

export type WatchTrigger = 'list' | 'advance';

export type PageWatchDeps = {
  env: OverlayEnv;
  doc: Document;
  /** 浮层挂着（认出了申请表）的时候才存 */
  active(): boolean;
  /** 浮层自己正在点页面（Fill、读下拉选项、写 Claude 的答案）：这时展开的列表不是我打开的 */
  busy(): boolean;
  save(trigger: WatchTrigger): void;
  /** 测试用：jsdom 里没有布局，派发的事件也都不是 isTrusted */
  visible?(el: Element): boolean;
  trusted?(event: Event): boolean;
  now?(): number;
};

/** 我按了键、点了鼠标之后这么久之内出现的列表算我打开的 */
const USER_WINDOW_MS = 3000;
/** 列表停止变化这么久再存（打字搜索时选项一直在变） */
export const LIST_SETTLE_MS = 700;

const LIST = '[role="listbox"], [data-automation-id="activeListContainer"]';
const OPTION = '[role="option"], li';
const BUTTON = 'button, [role="button"], input[type="submit"], input[type="button"]';
/** Workday 页脚的 Next / Save and Continue / Submit */
const WORKDAY_NEXT = '[data-automation-id="pageFooterNextButton"], [data-automation-id="bottom-navigation-next-button"]';
const ADVANCE_TEXT = /^(next|continue|save (and|&) continue|review|submit|submit (my |your )?application|send application)$/i;
const OVERLAY_HOST = 'apply-autofill';

export function watchPage(deps: PageWatchDeps): void {
  const { env, doc } = deps;
  const view = doc.defaultView;
  if (!view) return;
  const now = deps.now ?? (() => Date.now());
  const trusted = deps.trusted ?? ((event: Event) => event.isTrusted);
  const visible = deps.visible ?? ((el: Element) => el.checkVisibility());
  const fromPage = (event: Event) =>
    trusted(event) && !(event.target instanceof view.Element && event.target.closest(OVERLAY_HOST));

  let lastInput = Number.NEGATIVE_INFINITY;
  const noteInput = (event: Event) => {
    if (fromPage(event)) lastInput = now();
  };
  env.addEventListener(view, 'pointerdown', noteInput, { capture: true });
  env.addEventListener(view, 'keydown', noteInput, { capture: true });

  // ---- list ----
  let lastList = '';
  let settle: number | undefined;
  const checkLists = () => {
    settle = undefined;
    if (!deps.active() || deps.busy()) return;
    const signature = openListSignature(doc, visible);
    if (!signature || signature === lastList) return;
    lastList = signature;
    deps.save('list');
  };
  const observer = new view.MutationObserver(() => {
    if (now() - lastInput > USER_WINDOW_MS || !deps.active() || deps.busy()) return;
    if (settle !== undefined) clearTimeout(settle);
    settle = env.setTimeout(checkLists, LIST_SETTLE_MS);
  });
  observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'hidden'] });
  env.signal.addEventListener('abort', () => observer.disconnect(), { once: true });

  // ---- advance ----
  // 捕获阶段、挂在 window 上：比页面自己的点击处理先跑，页面换走之前存下来
  env.addEventListener(
    view,
    'click',
    (event: Event) => {
      if (!fromPage(event) || !deps.active() || !(event.target instanceof view.Element)) return;
      const button = event.target.closest(BUTTON);
      if (button && isAdvanceButton(button)) deps.save('advance');
    },
    { capture: true },
  );
  // 在输入框里按回车提交表单
  env.addEventListener(
    view,
    'submit',
    (event: Event) => {
      if (fromPage(event) && deps.active()) deps.save('advance');
    },
    { capture: true },
  );
}

/** 展开着的列表里的选项（前 60 个），连成一串；没有展开的列表返回 '' */
function openListSignature(doc: Document, visible: (el: Element) => boolean): string {
  const texts: string[] = [];
  for (const list of doc.querySelectorAll(LIST)) {
    if (list.closest(OVERLAY_HOST) || !visible(list)) continue;
    for (const option of [...list.querySelectorAll(OPTION)].slice(0, 60)) {
      const text = (option.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text) texts.push(text);
    }
  }
  return texts.join('\n');
}

export function isAdvanceButton(button: Element): boolean {
  if (button.matches(WORKDAY_NEXT)) return true;
  const text = (button.localName === 'input' ? (button.getAttribute('value') ?? '') : (button.textContent ?? '')).replace(/\s+/g, ' ').trim();
  return ADVANCE_TEXT.test(text);
}
