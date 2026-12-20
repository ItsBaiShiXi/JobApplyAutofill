// debug 高亮：给页面上的字段加边框，鼠标停上去显示题目和匹配到的 profile key（PLAN「测试与调试」）。
// 字段在页面里、不在浮层的 Shadow DOM 里，所以样式放进页面的 <style>（Greenhouse 的 react-select
// 本身就在运行时插 <style>，页面允许内联样式）。只加 data-autofill-* 属性和 title，关掉时原样还原。
// 状态不只靠颜色区分：线型不同（实线 / 点线 / 虚线），title 里也写明状态。

import type { FieldDescriptor } from '@/lib/adapters/types';
import { isReactSelectInput, select2Widget } from '@/lib/engine/select';

/** found：Fill 之前，只是认出来了；answered：Claude 答的、我确认后写进去的；其余同 FieldResult.status */
export type HighlightState = 'found' | 'filled' | 'kept' | 'unfilled' | 'answered';

export type HighlightEntry = { field: FieldDescriptor; state: HighlightState; tip: string };

const STATE_ATTR = 'data-autofill-state';
const FLASH_ATTR = 'data-autofill-flash';
const STYLE_ID = 'apply-autofill-highlight';
const FLASH_MS = 2400;

// PLAN：绿 = 规则填，蓝 = LLM 填（我在 Review 里确认过的），红 = 未填
const CSS = `
[${STATE_ATTR}] { outline-offset: 2px !important; }
[${STATE_ATTR}="found"] { outline: 2px solid #8250df !important; }
[${STATE_ATTR}="filled"] { outline: 2px solid #1a7f37 !important; }
[${STATE_ATTR}="kept"] { outline: 2px dotted #57606a !important; }
[${STATE_ATTR}="unfilled"] { outline: 3px dashed #cf222e !important; }
[${STATE_ATTR}="answered"] { outline: 3px double #0969da !important; }
[${FLASH_ATTR}] { animation: apply-autofill-flash 0.8s ease-out 3 !important; }
@keyframes apply-autofill-flash {
  from { box-shadow: 0 0 0 6px rgb(207 34 46 / 0.6); }
  to { box-shadow: 0 0 0 6px rgb(207 34 46 / 0); }
}
@media (prefers-reduced-motion: reduce) {
  [${FLASH_ATTR}] { animation: none !important; box-shadow: 0 0 0 6px rgb(207 34 46 / 0.6) !important; }
}
`;

/** 边框画在哪个元素上：react-select 画外框，Select2 画它画出来的控件，上传框画整组，单选 / 多选画整组 */
export function highlightTarget(field: FieldDescriptor): Element {
  const { el } = field;
  if (field.kind === 'file') return el.closest('[role=group], fieldset') ?? el;
  if (field.inputs && field.inputs.length > 1) {
    return el.closest('fieldset, [role=radiogroup], [role=group]') ?? el;
  }
  if (isReactSelectInput(el)) return el.closest('[class*="select__control"]') ?? el;
  return select2Widget(el) ?? el;
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (doc.head ?? doc.documentElement).append(style);
}

export type Highlighter = {
  show(entries: readonly HighlightEntry[]): void;
  clear(): void;
  /** 滚到字段之后闪几下，提醒在哪；不受高亮开关影响 */
  flash(field: FieldDescriptor): void;
  /** 清掉高亮和样式（content script 失效时） */
  remove(): void;
};

export function createHighlighter(doc: Document, setTimer: (fn: () => void, ms: number) => unknown): Highlighter {
  // 加过边框的元素 → 原来的 title（null = 原来没有）
  const marked = new Map<Element, string | null>();
  // 正在闪的元素 → 第几次闪：连点时只有最后一次的定时器收尾
  const flashing = new Map<Element, number>();

  const clear = () => {
    for (const [el, title] of marked) {
      el.removeAttribute(STATE_ATTR);
      if (title === null) el.removeAttribute('title');
      else el.setAttribute('title', title);
    }
    marked.clear();
  };

  return {
    show(entries) {
      clear();
      ensureStyle(doc);
      for (const { field, state, tip } of entries) {
        const target = highlightTarget(field);
        if (marked.has(target)) continue; // 同一个外框只画第一道题
        marked.set(target, target.getAttribute('title'));
        target.setAttribute(STATE_ATTR, state);
        target.setAttribute('title', tip);
      }
    },
    clear,
    flash(field) {
      ensureStyle(doc);
      const target = highlightTarget(field);
      // 连点两次：先去掉属性、强制重排，动画才会从头播放
      target.removeAttribute(FLASH_ATTR);
      void target.getBoundingClientRect();
      target.setAttribute(FLASH_ATTR, '');
      const round = (flashing.get(target) ?? 0) + 1;
      flashing.set(target, round);
      setTimer(() => {
        if (flashing.get(target) !== round) return;
        target.removeAttribute(FLASH_ATTR);
        flashing.delete(target);
      }, FLASH_MS);
    },
    remove() {
      clear();
      for (const el of flashing.keys()) el.removeAttribute(FLASH_ATTR);
      flashing.clear();
      doc.getElementById(STYLE_ID)?.remove();
    },
  };
}
