// 提交成功了没有：网址会变的（Greenhouse、Lever）看确认页的网址（submitted.ts）；网址不变的（Ashby、Workday、别的网站）看这里。
// 我自己点了 Submit 之后的一分钟里，页面上出现了“提交成功”才算：点之前就有的字不算，点了没成功（必填题空着）也不算。
// 只听、只看，不点任何按钮。标错了 side panel 里有 Undo submitted。

import type { AtsAdapter } from '@/lib/adapters/types';
import type { OverlayEnv } from '@/lib/overlay/dom';

/** 点了 Submit 之后看多久 */
export const WATCH_MS = 60_000;
const CHECK_EVERY_MS = 500;
const OVERLAY_HOST = 'apply-autofill';

const BUTTON = 'button, [role="button"], input[type="submit"], input[type="button"]';
const SUBMIT_TEXT = /^(submit|submit (my |your )?application|send (my |your )?application|apply|apply now)$/i;

// 整句的成功提示。“Thank you for your interest” 岗位介绍里也有，不收
export const SUCCESS_TEXT =
  /thank(s| you) for (applying|(submitting )?your application)|\bapplication (has been |have been |was |is )?(successfully )?(submitted|received)\b|\b(successfully submitted|you(['’]ve| have) (successfully )?(submitted|applied))\b|we(['’]ve| have) received your application/i;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** 页面上看得见的字里有没有“提交成功”（innerText 不含隐藏的元素和 Shadow DOM 里的浮层；jsdom 没有 innerText） */
export function saysSubmitted(doc: Document): boolean {
  const body = doc.body as HTMLElement | null;
  return SUCCESS_TEXT.test(squash(body?.innerText ?? body?.textContent ?? ''));
}

export function isSubmitButton(button: Element): boolean {
  const text = button.localName === 'input' ? button.getAttribute('value') : button.textContent;
  return SUBMIT_TEXT.test(squash(text ?? ''));
}

export type SubmitWatchDeps = {
  env: OverlayEnv;
  doc: Document;
  adapter: Pick<AtsAdapter, 'isApplicationForm' | 'submitted'>;
  /** 我点了 Submit（成没成功还不知道）：url 是这时的网址 */
  onSubmitting?(url: string): void;
  /** 提交成功：url 是点 Submit 时的网址 */
  onSubmitted(url: string): void;
  /** 测试用：jsdom 派发的事件都不是 isTrusted */
  trusted?(event: Event): boolean;
};

export function watchSubmission({ env, doc, adapter, onSubmitting, onSubmitted, trusted = (e) => e.isTrusted }: SubmitWatchDeps): void {
  const view = doc.defaultView;
  if (!view) return;
  // 各家自己认得准的用自己的；没有的（Generic）要成功的字出现、而且申请表不见了
  const succeeded = () => (adapter.submitted ? adapter.submitted(doc) : saysSubmitted(doc) && !adapter.isApplicationForm(doc));

  let round = 0;
  const start = () => {
    if (adapter.submitted ? adapter.submitted(doc) : saysSubmitted(doc)) return; // 点之前就写着：分不清，不猜
    const mine = ++round; // 又点了一次：从头看，旧的那轮作废
    const url = doc.location.href;
    const until = Date.now() + WATCH_MS;
    onSubmitting?.(url);
    const check = () => {
      if (mine !== round) return;
      if (succeeded()) {
        round++;
        onSubmitted(url);
      } else if (Date.now() < until) {
        env.setTimeout(check, CHECK_EVERY_MS);
      }
    };
    env.setTimeout(check, CHECK_EVERY_MS);
  };

  const fromPage = (event: Event): Element | undefined =>
    trusted(event) && event.target instanceof view.Element && !event.target.closest(OVERLAY_HOST) ? event.target : undefined;
  // 捕获阶段：比页面自己的处理先跑，先看清楚点之前的样子
  env.addEventListener(
    view,
    'click',
    (event: Event) => {
      const button = fromPage(event)?.closest(BUTTON);
      if (button && isSubmitButton(button)) start();
    },
    { capture: true },
  );
  env.addEventListener(view, 'submit', (event: Event) => void (fromPage(event) && start()), { capture: true });
}
