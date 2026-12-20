// 按钮组形式的单选：每个选项是一个能点的元素，选中的那个
//   - 按钮（Ashby 的 Yes/No）：aria-pressed="true"
//   - ARIA 单选（role=radio，Workable 的单选题；原生 radio 藏在里面、aria-hidden）：aria-checked="true"
// 已经选中的不再点：Ashby 的按钮再点一次会取消选中。
// 选项里面套着 <label> 时点 label（Workable 的 YES/NO：role=radio > label > 藏着的 radio）：
// 真人点的是选项上的文字，落在 label 上，label 再去点那个 radio，页面才收到 change；只点外层不会传进去。

import { realClick } from './events';
import { FillError } from './fillError';
import { waitFor, type WaitOptions } from './waitFor';

/** 这一项选中了没有 */
export function isPressed(el: Element): boolean {
  const state = el.getAttribute('role') === 'radio' ? 'aria-checked' : 'aria-pressed';
  return el.getAttribute(state) === 'true';
}

/** 选中的是第几个；都没选返回 undefined */
export function pressedIndex(buttons: readonly Element[]): number | undefined {
  const index = buttons.findIndex(isPressed);
  return index >= 0 ? index : undefined;
}

/**
 * 点下 button（已经选中就不动），等页面把它标成选中。
 * label 是题目，用在报错里
 */
export async function pressToggle(button: HTMLElement, label: string, wait: WaitOptions = {}): Promise<void> {
  if (isPressed(button)) return;
  const text = button.textContent?.trim() ?? '';
  realClick(button.querySelector('label') ?? button);
  try {
    await waitFor(() => isPressed(button), {
      timeout: 2000,
      what: `"${text}" to be selected`,
      ...wait,
      root: button,
    });
  } catch (err) {
    if (wait.signal?.aborted) throw err;
    throw new FillError(label, `the page did not take the click on "${text}"`);
  }
}
