import { FillError } from './fillError';
import { labelFor } from './labelFor';

/**
 * 勾选 / 取消勾选 radio 和 checkbox。用 click() 而不是改 checked：
 * 只改 checked 不会触发框架的 onChange，页面状态不会更新。
 */
export function setChecked(input: HTMLInputElement, checked: boolean): void {
  if (input.type === 'radio' && !checked) {
    throw new FillError(labelFor(input), 'a radio button cannot be unchecked; check another option instead');
  }
  if (input.checked !== checked) input.click();
  if (input.checked !== checked) {
    throw new FillError(labelFor(input), `could not ${checked ? 'check' : 'uncheck'} the box`);
  }
}
