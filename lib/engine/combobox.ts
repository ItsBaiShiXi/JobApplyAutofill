// ARIA combobox（Ashby 的地点）：输入框 role=combobox，输入后页面画出 role=listbox，
// 输入框的 aria-controls 指向它，每项是 role=option。列表常挂在 body 下的浮层里，不在题目里面，
// 而且只在展开时才有 aria-controls，所以每次都按 id 重新找。
// react-select 的输入框也是 role=combobox，它走 select.ts，这里不管。
// 挑不出来就把输入框清空再交还，不留半截文字。

import { realClick } from './events';
import { FillError } from './fillError';
import { labelFor } from './labelFor';
import { pickOptionIndex, type PickMode } from './pickOption';
import { isReactSelectInput } from './select';
import { setNativeValue } from './setValue';
import { waitFor, type WaitOptions } from './waitFor';

const squash = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export type AriaComboboxOptions = WaitOptions & {
  /** 输进框里去搜的文字 */
  search: string;
  mode?: PickMode;
};

/** 输入框形式的 ARIA combobox（不是 react-select） */
export function isAriaCombobox(el: Element): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.getAttribute('role') === 'combobox' && !isReactSelectInput(el);
}

/** 现在展开的列表里的选项；没展开返回 [] */
function optionsOf(input: HTMLInputElement): HTMLElement[] {
  const id = input.getAttribute('aria-controls') ?? input.getAttribute('aria-owns');
  const list = id ? input.ownerDocument.getElementById(id) : null;
  return list ? Array.from(list.querySelectorAll<HTMLElement>('[role=option]')) : [];
}

/**
 * 在 input 里输入 search，等列表出现新的选项，按 wanted（优先级从高到低）挑一项点下去。
 * 返回选中项的文字；没有选项、挑不出来或页面没收下时清空输入框并抛 FillError
 */
export async function chooseAriaOption(
  input: HTMLInputElement,
  wanted: readonly string[],
  options: AriaComboboxOptions,
): Promise<string> {
  const { search, mode = 'loose', ...wait } = options;
  const label = labelFor(input);
  const root = input.ownerDocument.body ?? input.ownerDocument.documentElement;
  // 之前搜出来、还挂着的旧选项不算
  const stale = new Set(optionsOf(input));
  const fresh = () => optionsOf(input).filter((el) => !stale.has(el));

  const giveUp = (why: string): never => {
    setNativeValue(input, ''); // 带失焦：页面会顺手收起列表
    throw new FillError(label, why);
  };

  // 没等到选项就清空再搜一次：真实页面上偶尔有一次搜索请求迟迟不回来
  let found: HTMLElement[] | undefined;
  for (let attempt = 0; attempt < 2 && !found; attempt++) {
    if (attempt > 0) setNativeValue(input, '', { blur: false });
    setNativeValue(input, search, { blur: false });
    try {
      found = await waitFor(() => (fresh().length > 0 ? fresh() : undefined), {
        timeout: 6000,
        what: `options for "${search}"`,
        ...wait,
        root,
      });
    } catch (err) {
      if (wait.signal?.aborted) throw err;
    }
  }
  if (!found) return giveUp(`no options for "${search}"`);

  const texts = found.map((el) => squash(el.textContent));
  const index = pickOptionIndex(texts, wanted, mode);
  const target = index === undefined ? undefined : found[index];
  if (index === undefined || !target) {
    return giveUp(`no option matches ${JSON.stringify(wanted)} (got ${JSON.stringify(texts.slice(0, 5))})`);
  }
  const picked = texts[index] ?? '';
  realClick(target);
  try {
    // 改 value 属性不算 DOM 变化，MutationObserver 看不到，另外定时复查
    await waitFor(() => squash(input.value) === picked, {
      timeout: 2000,
      interval: 100,
      what: `"${picked}" in the box`,
      ...wait,
      root,
    });
  } catch (err) {
    if (wait.signal?.aborted) throw err;
    return giveUp(`the page did not take the option "${picked}" (shows "${input.value}")`);
  }
  input.dispatchEvent(new FocusEvent('blur'));
  input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  return picked;
}
