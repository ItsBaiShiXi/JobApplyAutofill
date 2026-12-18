// 模拟用户操作的事件。脚本派发的事件 isTrusted = false，主流 ATS 不检查这个；
// 真遇到检查的站点，再按 PLAN.md 用 chrome.debugger 发可信事件。

const mouseInit = (): MouseEventInit => ({ bubbles: true, cancelable: true, view: window, button: 0 });

function pointer(type: string): Event {
  // jsdom 等环境可能没有 PointerEvent，退回 MouseEvent
  return typeof PointerEvent === 'function' ? new PointerEvent(type, mouseInit()) : new MouseEvent(type, mouseInit());
}

/** 按下（不松开）：react-select 靠 control 上的 mousedown 打开菜单 */
export function mouseDown(el: Element): void {
  el.dispatchEvent(pointer('pointerdown'));
  el.dispatchEvent(new MouseEvent('mousedown', mouseInit()));
}

/** 完整的一次点击：pointerdown → mousedown → pointerup → mouseup → click */
export function realClick(el: Element): void {
  mouseDown(el);
  el.dispatchEvent(pointer('pointerup'));
  el.dispatchEvent(new MouseEvent('mouseup', mouseInit()));
  el.dispatchEvent(new MouseEvent('click', mouseInit()));
}

const KEY_CODES: Record<string, number> = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Tab: 9, ' ': 32 };

/** 按一下键（keydown + keyup）。keyCode 是给老代码看的，React 读的是 key */
export function pressKey(el: Element, key: string): void {
  const init: KeyboardEventInit = { key, bubbles: true, cancelable: true, keyCode: KEY_CODES[key] ?? 0 };
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}
