// 模拟用户操作的事件。脚本派发的事件 isTrusted = false，主流 ATS 不检查这个；
// 真遇到检查的站点，再按 PLAN.md 用 chrome.debugger 发可信事件。

// view 用元素自己所在的窗口（iframe 里的表单不是顶层 window）
function mouseInit(el: Element): MouseEventInit {
  return { bubbles: true, cancelable: true, view: el.ownerDocument.defaultView, button: 0 };
}

/** 构造鼠标 / 指针事件。vitest 的 jsdom 不认任何 view（构造时抛 TypeError），这时去掉 view 再构造 */
function mouseEvent(el: Element, type: string, Ctor: typeof MouseEvent = MouseEvent): MouseEvent {
  const init = mouseInit(el);
  try {
    return new Ctor(type, init);
  } catch {
    const { view: _view, ...rest } = init;
    return new Ctor(type, rest);
  }
}

function pointer(el: Element, type: string): Event {
  // jsdom 等环境可能没有 PointerEvent，退回 MouseEvent
  return mouseEvent(el, type, typeof PointerEvent === 'function' ? PointerEvent : MouseEvent);
}

/** 按下（不松开）：react-select 靠 control 上的 mousedown 打开菜单 */
export function mouseDown(el: Element): void {
  el.dispatchEvent(pointer(el, 'pointerdown'));
  el.dispatchEvent(mouseEvent(el, 'mousedown'));
}

/** 完整的一次点击：pointerdown → mousedown → pointerup → mouseup → click */
export function realClick(el: Element): void {
  mouseDown(el);
  el.dispatchEvent(pointer(el, 'pointerup'));
  el.dispatchEvent(mouseEvent(el, 'mouseup'));
  el.dispatchEvent(mouseEvent(el, 'click'));
}

const KEY_CODES: Record<string, number> = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Tab: 9, ' ': 32 };

/** 按一下键（keydown + keyup）。keyCode 是给老代码看的，React 读的是 key */
export function pressKey(el: Element, key: string): void {
  const init: KeyboardEventInit = { key, bubbles: true, cancelable: true, keyCode: KEY_CODES[key] ?? 0 };
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}
