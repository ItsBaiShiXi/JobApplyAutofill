// 按钮组形式的单选（Ashby 的 Yes/No）：每个选项是一个 button，按下的那个 aria-pressed="true"。
// 已经按下的不再点：Ashby 的按钮再点一次会取消选中。

import { realClick } from './events';
import { FillError } from './fillError';
import { waitFor, type WaitOptions } from './waitFor';

/** 按下的是第几个按钮；都没按下返回 undefined */
export function pressedIndex(buttons: readonly Element[]): number | undefined {
  const index = buttons.findIndex((button) => button.getAttribute('aria-pressed') === 'true');
  return index >= 0 ? index : undefined;
}

/**
 * 按下 button（已经按下就不动），等页面把它标成 aria-pressed="true"。
 * label 是题目，用在报错里
 */
export async function pressToggle(button: HTMLElement, label: string, wait: WaitOptions = {}): Promise<void> {
  if (button.getAttribute('aria-pressed') === 'true') return;
  realClick(button);
  try {
    await waitFor(() => button.getAttribute('aria-pressed') === 'true', {
      timeout: 2000,
      what: `"${button.textContent?.trim() ?? ''}" to be pressed`,
      ...wait,
      root: button,
    });
  } catch (err) {
    if (wait.signal?.aborted) throw err;
    throw new FillError(label, `the page did not take the click on "${button.textContent?.trim() ?? ''}"`);
  }
}
