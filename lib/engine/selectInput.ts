// Workday 的搜索选择框（How Did You Hear、Field of Study、Skills、电话国家代码）：
// input[data-uxi-widget-type=selectinput]，外面一层 [data-uxi-widget-type=multiselect]（multiSelectContainer）。
// 选中的项是它里面 selectedItemList 列表（role=listbox，aria-label "items selected"）里的一个个 selectedItem（role=option）。
// 输入后按 Enter 才去搜、点右边的图标列出全部：选项的样子要等存下展开时的页面再写（Phase 5 第 2 步后半），现在只读已选项。

export const SELECT_INPUT = 'input[data-uxi-widget-type="selectinput"]';

const squash = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export function isSelectInput(el: Element): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.matches(SELECT_INPUT);
}

/** 已选项的文字（按页面顺序）；一项都没选返回 [] */
export function selectInputValues(input: HTMLInputElement): string[] {
  const box = input.closest('[data-uxi-widget-type="multiselect"]');
  if (!box) return [];
  // 选择器列表本身按页面顺序、不重复地返回
  return Array.from(box.querySelectorAll('[data-automation-id="selectedItem"], [data-uxi-widget-type="selectinputlist"] [role=option]'))
    .map((item) => squash(item.textContent))
    .filter(Boolean);
}
