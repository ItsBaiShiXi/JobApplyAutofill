// 按钮形式的下拉框（Workday）：button[aria-haspopup=listbox]，按钮上的字是选中项，没选时是 "Select One" 这类占位文字。
// 点一下展开 role=listbox，每项 role=option。列表挂在 body 下的浮层里：按钮有 aria-controls 就按它找，
// 没有就找点开以后新出现的那个 listbox（页面上本来就有的 listbox 不算，比如搜索选择框里已选项的列表）。
// 点下选项后等按钮上的字变成它，才算页面收下了。挑不出来就按 Esc 收起列表，不动选中项。

import { pressKey, realClick } from './events';
import { FillError } from './fillError';
import { labelFor } from './labelFor';
import { isPlaceholderOption, normText } from './pickOption';
import { waitFor, type WaitOptions } from './waitFor';

const squash = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export function isListboxButton(el: Element): el is HTMLButtonElement {
  return el instanceof HTMLButtonElement && el.getAttribute('aria-haspopup') === 'listbox';
}

/** 选中项的文字；没选（占位文字，或 Workday 存选中项 id 的 value 是空的）返回 undefined */
export function listboxButtonValue(button: HTMLButtonElement): string | undefined {
  const text = squash(button.textContent);
  if (isPlaceholderOption(normText(text)) || (button.hasAttribute('value') && button.value === '')) return undefined;
  return text;
}

/** 展开着的列表里的选项 */
function optionsIn(list: Element): HTMLElement[] {
  return Array.from(list.querySelectorAll<HTMLElement>('[role=option]')).filter(
    (option) => option.getAttribute('aria-disabled') !== 'true',
  );
}

function openList(button: HTMLButtonElement, before: ReadonlySet<Element>): Element | undefined {
  const doc = button.ownerDocument;
  const id = button.getAttribute('aria-controls') ?? button.getAttribute('aria-owns');
  const controlled = id ? doc.getElementById(id) : null;
  if (controlled && optionsIn(controlled).length > 0) return controlled;
  return Array.from(doc.querySelectorAll('[role=listbox]')).find((list) => !before.has(list) && optionsIn(list).length > 0);
}

/**
 * 点开下拉框，用 choose 从全部选项的文字里挑一项点下去，返回它的文字。
 * choose 挑不出来（返回 undefined）就收起列表、返回 undefined；列表打不开或页面没收下时抛 FillError
 */
export async function chooseFromListbox(
  button: HTMLButtonElement,
  choose: (texts: string[]) => number | undefined,
  wait: WaitOptions = {},
): Promise<string | undefined> {
  const label = labelFor(button);
  const doc = button.ownerDocument;
  const root = doc.body ?? doc.documentElement;
  const close = () => pressKey(doc.activeElement ?? button, 'Escape');
  const before = new Set(doc.querySelectorAll('[role=listbox]'));

  realClick(button);
  let list: Element;
  try {
    list = await waitFor(() => openList(button, before), { timeout: 3000, what: 'the list to open', ...wait, root });
  } catch (err) {
    if (wait.signal?.aborted) throw err;
    throw new FillError(label, 'the list did not open');
  }

  const options = optionsIn(list);
  const texts = options.map((option) => squash(option.textContent));
  const index = choose(texts);
  const target = index === undefined ? undefined : options[index];
  const picked = index === undefined ? undefined : texts[index];
  if (!target || picked === undefined) {
    close();
    return undefined;
  }
  realClick(target);
  try {
    await waitFor(() => squash(button.textContent) === picked, {
      timeout: 2000,
      what: `"${picked}" on the button`,
      ...wait,
      root,
    });
  } catch (err) {
    if (wait.signal?.aborted) throw err;
    close();
    throw new FillError(label, `the page did not take the option "${picked}" (shows "${squash(button.textContent)}")`);
  }
  return picked;
}

/** 只读选项文字（给 Claude 出题用）：点开读完就收起 */
export async function readListboxOptions(button: HTMLButtonElement, wait: WaitOptions = {}): Promise<string[]> {
  let texts: string[] = [];
  await chooseFromListbox(
    button,
    (all) => {
      texts = all;
      return undefined;
    },
    wait,
  );
  return texts;
}
