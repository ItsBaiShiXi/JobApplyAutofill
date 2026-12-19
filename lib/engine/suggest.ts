// 联想输入框：输入文字，等页面画出联想列表，挑一项点下去。给没有 ARIA 的自制控件用
// （Lever 的 Current location：输入后防抖搜索，列表项是 div，按 mousedown 选中；
// 不从列表里挑，失焦时整个框会被清空）。
// 挑不出来就把输入框清空再交还，不留半截文字。

import { pressKey, realClick } from './events';
import { FillError } from './fillError';
import { labelFor } from './labelFor';
import { pickOptionIndex, type PickMode } from './pickOption';
import { setNativeValue } from './setValue';
import { waitFor, type WaitOptions } from './waitFor';

const squash = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export type Suggestions = {
  /** 放联想项的容器 */
  list: Element;
  /** 容器里每一项的选择器 */
  item: string;
};

export type SuggestOptions = WaitOptions & {
  /** 输进框里去搜的文字 */
  search: string;
  mode?: PickMode;
};

/**
 * 在 input 里输入 search，等出现新的联想项，按 wanted（优先级从高到低）挑一项点下去。
 * 返回选中项的文字；没有联想、挑不出来或页面没收下时清空输入框并抛 FillError
 */
export async function chooseSuggestion(
  input: HTMLInputElement,
  suggestions: Suggestions,
  wanted: readonly string[],
  options: SuggestOptions,
): Promise<string> {
  const { search, mode = 'loose', ...wait } = options;
  const items = () => Array.from(suggestions.list.querySelectorAll<HTMLElement>(suggestions.item));
  // 之前搜出来、还挂着的旧联想项不算
  const stale = new Set(items());
  const fresh = () => items().filter((el) => !stale.has(el));

  const giveUp = (why: string): never => {
    setNativeValue(input, ''); // 带失焦：页面会顺手收起列表
    throw new FillError(labelFor(input), why);
  };

  setNativeValue(input, search, { blur: false });
  // Lever 在 keydown 时才发搜索请求；按一下最后一个字符的键，和真的打字一样。
  // 没等到联想就再按一次、再搜一次：真实页面上偶尔有一次搜索请求迟迟不回来
  let found: HTMLElement[] | undefined;
  for (let attempt = 0; attempt < 2 && !found; attempt++) {
    pressKey(input, search.at(-1) ?? ' ');
    try {
      found = await waitFor(() => (fresh().length > 0 ? fresh() : undefined), {
        timeout: 6000,
        what: `suggestions for "${search}"`,
        ...wait,
        root: suggestions.list,
      });
    } catch (err) {
      if (wait.signal?.aborted) throw err;
    }
  }
  if (!found) return giveUp(`no suggestions for "${search}"`);

  const texts = found.map((el) => squash(el.textContent));
  const index = pickOptionIndex(texts, wanted, mode);
  const target = index === undefined ? undefined : found[index];
  if (index === undefined || !target) {
    return giveUp(`no suggestion matches ${JSON.stringify(wanted)} (got ${JSON.stringify(texts.slice(0, 5))})`);
  }
  realClick(target);
  input.dispatchEvent(new FocusEvent('blur'));
  input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  const picked = texts[index] ?? '';
  if (squash(input.value) !== picked) {
    return giveUp(`the page did not take the suggestion "${picked}" (shows "${input.value}")`);
  }
  return picked;
}
