// 提交成功了没有：网址会变的（Greenhouse、Lever）看确认页的网址（submitted.ts）；网址不变的（Ashby、Workday、别的网站）看这里。
// 我自己点了 Submit 之后的一分钟里，页面上出现了“提交成功”才算：点之前就有的字不算，点了没成功（必填题空着）也不算。
// 只听、只看，不点任何按钮。标错了投递页上有 Not submitted。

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

/** 页面上看得见的字（innerText 不含隐藏的元素和 Shadow DOM 里的浮层；jsdom 没有 innerText） */
export function pageText(doc: Document): string {
  const body = doc.body as HTMLElement | null;
  return squash(body?.innerText ?? body?.textContent ?? '');
}

/** 页面上有没有写着“提交成功” */
export const saysSubmitted = (doc: Document): boolean => SUCCESS_TEXT.test(pageText(doc));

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

/** 打开一页以后看多久有没有写着投过：岗位页是脚本画出来的 */
export const APPLIED_WATCH_MS = 20_000;

/**
 * 提交的当下没认出来时的兜底：岗位页上写着我哪天投过，就报告是哪个岗位、哪天。
 * 返回的函数在每次打开一页、站内跳转时调。跳转时上一个岗位的那句话可能还没换掉：要先看到它消失，再出现的才算
 */
export function watchApplied(
  env: Pick<OverlayEnv, 'setTimeout'>,
  doc: Document,
  appliedOn: (doc: Document) => string | undefined,
  onApplied: (url: string, date: string) => void,
): (navigated: boolean) => void {
  let round = 0;
  return (navigated) => {
    const mine = ++round;
    let stale = navigated && appliedOn(doc) !== undefined;
    const until = Date.now() + APPLIED_WATCH_MS;
    const check = () => {
      if (mine !== round) return;
      const date = appliedOn(doc);
      if (date === undefined) stale = false;
      else if (!stale) return onApplied(doc.location.href, date);
      if (Date.now() < until) env.setTimeout(check, CHECK_EVERY_MS);
    };
    env.setTimeout(check, CHECK_EVERY_MS);
  };
}
