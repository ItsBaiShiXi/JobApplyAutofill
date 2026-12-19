// 下拉框：原生 <select>（包括 jQuery Select2 包装过的）和 react-select（Greenhouse 新版 job-boards）。
// ARIA combobox（Ashby、Workday）在 Phase 2 加。

import { mouseDown, pressKey, realClick } from './events';
import { FillError } from './fillError';
import { labelFor } from './labelFor';
import { normText, pickOption, type PickMode } from './pickOption';
import { setNativeValue } from './setValue';
import { sleep, waitFor, type WaitOptions } from './waitFor';

const squash = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export type ChooseOptions = WaitOptions & {
  mode?: PickMode;
  /** 先在搜索框里输入这段文字再挑：选项很多（学校）或要联网搜索（城市）的下拉框用 */
  search?: string;
};

// ---------- 原生 <select> ----------

export function nativeSelectOptions(select: HTMLSelectElement): string[] {
  return Array.from(select.options, (o) => squash(o.text));
}

/**
 * jQuery Select2（Lever 的学校下拉）：原生 select 加上 select2-hidden-accessible 藏起来（aria-hidden、1px），
 * 紧跟着画一个 .select2-container 给人点。值还是存在原生 select 上，Select2 监听它的 change 事件更新显示，
 * 所以照原生 select 写。返回画出来的那个容器；不是 Select2 返回 null
 */
export function select2Widget(el: Element): Element | null {
  if (!(el instanceof HTMLSelectElement) || !el.classList.contains('select2-hidden-accessible')) return null;
  const next = el.nextElementSibling;
  return next?.classList.contains('select2-container') ? next : null;
}

/**
 * 原生 select 用 option.selected 写入再派发 change。React 只给 input / textarea 装值追踪器，
 * select 的 onChange 直接响应 change 事件，所以这里不需要原生 setter。
 */
export function chooseNativeOption(select: HTMLSelectElement, wanted: readonly string[], mode: PickMode = 'loose'): string {
  const option = pickOption(Array.from(select.options), wanted, mode);
  if (!option) throw new FillError(labelFor(select), `no single option matches ${JSON.stringify(wanted)}`);
  if (!option.selected) {
    select.focus();
    option.selected = true;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return squash(option.text);
}

// ---------- react-select ----------
// 结构：.select__control > .select__value-container > input[role=combobox]
// 选项只在菜单打开时才在 DOM 里；打开后 input 的 aria-controls 指向 role=listbox 的菜单

function controlOf(input: Element): HTMLElement | null {
  return input.closest<HTMLElement>('[class*="select__control"]');
}

export function isReactSelectInput(el: Element): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.getAttribute('role') === 'combobox' && controlOf(el) !== null;
}

/** 多选的 react-select（选中的值显示成一个个标签） */
export function isReactSelectMulti(input: Element): boolean {
  return controlOf(input)?.querySelector('[class*="value-container--is-multi"]') != null;
}

const isOpen = (input: HTMLInputElement) => input.getAttribute('aria-expanded') === 'true';

function menuOf(input: HTMLInputElement): Element | null {
  const id = input.getAttribute('aria-controls');
  const byId = id ? input.ownerDocument.getElementById(id) : null;
  if (byId) return byId;
  // 没有 aria-controls 的老版本：从 control 往上几层找菜单
  let node = controlOf(input)?.parentElement ?? null;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    const menu = node.querySelector('[role=listbox], [class*="select__menu"]');
    if (menu) return menu;
  }
  return null;
}

function optionElements(menu: Element): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>('[role=option], [class*="select__option"]'));
}

function isLoading(input: HTMLInputElement, menu: Element): boolean {
  return (
    menu.querySelector('[class*="menu-notice--loading"]') !== null ||
    controlOf(input)?.querySelector('[class*="loading-indicator"]') != null
  );
}

/** 当前选中的值（单选是一个，多选是多个） */
export function reactSelectValues(input: HTMLInputElement): string[] {
  const control = controlOf(input);
  if (!control) return [];
  return Array.from(control.querySelectorAll('[class*="single-value"], [class*="multi-value__label"]'), (el) =>
    squash(el.textContent),
  );
}

/** 重新抛出取消（ctx 失效），其余错误交给调用方的兜底逻辑 */
function rethrowIfAborted(err: unknown, signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw err;
}

async function openMenu(input: HTMLInputElement, wait: WaitOptions): Promise<void> {
  if (isOpen(input)) return;
  const control = controlOf(input);
  if (!control) throw new FillError(labelFor(input), 'not a react-select input');
  mouseDown(control); // 和用户点一下一样：没聚焦时先聚焦再打开
  try {
    await waitFor(() => isOpen(input), { ...wait, timeout: 1000, what: 'menu to open' });
    return;
  } catch (err) {
    rethrowIfAborted(err, wait.signal);
  }
  // 页面没拿到焦点时 mousedown 可能打不开，改用键盘
  input.focus();
  pressKey(input, 'ArrowDown');
  await waitFor(() => isOpen(input), { ...wait, timeout: 2000, what: 'menu to open' });
}

function closeMenu(input: HTMLInputElement): void {
  if (isOpen(input)) pressKey(input, 'Escape');
  // 有的页面按了 Esc 菜单还开着（Greenhouse 搜索没结果之后），失焦一定会关；也免得焦点留在这一题上
  if (input.ownerDocument.activeElement === input) input.blur();
}

/**
 * 等选项稳定下来：菜单在、没在加载。
 * expectResults（刚输入了搜索词）：有的站点会延迟一会儿才发搜索请求，这段时间菜单显示 "No options"，
 * 所以空列表要持续 1.5 秒才算真的没有结果。
 */
async function settledOptions(input: HTMLInputElement, wait: WaitOptions, expectResults: boolean): Promise<HTMLElement[]> {
  await sleep(50, wait.signal); // 让 React 先处理刚才的事件，避免读到上一次的选项
  const start = Date.now();
  return waitFor(
    () => {
      const menu = menuOf(input);
      if (!menu || isLoading(input, menu)) return undefined;
      const options = optionElements(menu);
      if (options.length > 0 || !expectResults || Date.now() - start > 1500) return options;
      return undefined;
    },
    { interval: 100, ...wait, what: 'options to load' },
  );
}

/** 读出全部选项文字，读完关上菜单 */
export async function readReactSelectOptions(input: HTMLInputElement, wait: WaitOptions = {}): Promise<string[]> {
  await openMenu(input, wait);
  try {
    const options = await settledOptions(input, wait, false);
    return options.map((el) => squash(el.textContent));
  } finally {
    closeMenu(input);
  }
}

/** 挑一个选项点上，返回选中的文字；没有唯一匹配就关上菜单、抛 FillError，不猜 */
export async function chooseReactSelect(
  input: HTMLInputElement,
  wanted: readonly string[],
  options: ChooseOptions = {},
): Promise<string> {
  const { mode = 'loose', search, ...wait } = options;
  const label = labelFor(input);
  await openMenu(input, wait);
  if (search !== undefined) setNativeValue(input, search, { blur: false });
  const elements = await settledOptions(input, wait, search !== undefined);
  const option = pickOption(elements, wanted, mode);
  if (!option) {
    closeMenu(input);
    throw new FillError(label, `no single option matches ${JSON.stringify(wanted)} (${elements.length} options)`);
  }
  const text = squash(option.textContent);
  const want = normText(text);
  const before = reactSelectValues(input).map(normText);
  // 有的页面选中后只显示选项文字的一部分（电话国家选 "United States +1"，框里只显示 "+1"）：
  // 值变了、而且是所选选项里的完整单词，也算选上了
  const selected = () =>
    reactSelectValues(input)
      .map(normText)
      .some((v) => v === want || (v !== '' && !before.includes(v) && ` ${want} `.includes(` ${v} `)));
  realClick(option);
  try {
    await waitFor(selected, {
      ...wait,
      timeout: 3000,
      what: `"${text}" to be selected`,
    });
  } catch (err) {
    rethrowIfAborted(err, wait.signal);
    throw new FillError(label, `clicked "${text}" but the page did not select it`);
  }
  return text;
}

// ---------- 统一入口 ----------

export type SelectLike = HTMLSelectElement | HTMLInputElement;

export async function readOptions(el: SelectLike, wait: WaitOptions = {}): Promise<string[]> {
  if (el instanceof HTMLSelectElement) return nativeSelectOptions(el);
  if (isReactSelectInput(el)) return readReactSelectOptions(el, wait);
  throw new FillError(labelFor(el), 'unsupported dropdown');
}

export async function chooseOption(el: SelectLike, wanted: readonly string[], options: ChooseOptions = {}): Promise<string> {
  if (el instanceof HTMLSelectElement) return chooseNativeOption(el, wanted, options.mode);
  if (isReactSelectInput(el)) return chooseReactSelect(el, wanted, options);
  throw new FillError(labelFor(el), 'unsupported dropdown');
}
