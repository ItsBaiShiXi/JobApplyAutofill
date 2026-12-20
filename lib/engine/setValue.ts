import { FillError } from './fillError';
import { labelFor } from './labelFor';

export type TextControl = HTMLInputElement | HTMLTextAreaElement;

/**
 * 写文本框。直接 el.value = x 不会触发 React / Vue 的 onChange：React 在元素实例上装了一个
 * value 追踪器，赋值会同步更新追踪器，React 就认为值没变。所以要调原型上的原生 setter，再派发事件。
 * blur: false 用在 react-select 的搜索框上：blur 会关掉菜单、清空刚输入的关键词。
 */
export function setNativeValue(el: TextControl, value: string, options: { blur?: boolean } = {}): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (!setter) throw new FillError(labelFor(el), 'no native value setter');
  el.focus();
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  if (options.blur !== false) {
    // 部分表单在失焦时才校验。blur 不冒泡，React 17+ 听的是会冒泡的 focusout
    el.dispatchEvent(new FocusEvent('blur'));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  }
}

/** setNativeValue + 确认值真的写进去了（type=number 之类的输入框会拒收不合法的值）；返回页面上最终的值 */
export function setText(el: TextControl, value: string): string {
  setNativeValue(el, value);
  if (el.value !== value && !samePhoneNumber(el.value, value, dialCode(el))) {
    throw new FillError(labelFor(el), `value was not accepted (wanted "${value}", got "${el.value}")`);
  }
  return el.value;
}

const PHONE = /^\+?[\d\s().-]+$/;
const DIAL_CODE = /^\+\d{1,4}$/;
const digits = (s: string) => s.replace(/\D/g, '');

/**
 * intl-tel-input 的国家区号单独显示时（separateDialCode，Workable），区号从框里挪到旁边的国家按钮上：
 * 框里是 "415-555-0100"，按钮上是 "+1"。没有就返回 ""
 */
function dialCode(el: TextControl): string {
  const code = el.closest('.iti')?.querySelector('.iti__selected-dial-code')?.textContent?.trim() ?? '';
  return DIAL_CODE.test(code) ? code : '';
}

/**
 * 电话号码被页面格式化了：数字一样就算写进去了
 * - Greenhouse 的 intl-tel-input 把 "+1 415 555 0100" 改成 "+1 415-555-0100"
 * - 区号挪到国家按钮上的，区号 + 框里的数字要等于要写的：选中的国家不对（"+44"）就不算
 */
function samePhoneNumber(got: string, wanted: string, dial: string): boolean {
  if (!PHONE.test(wanted) || !PHONE.test(got) || digits(wanted).length < 7) return false;
  return digits(got) === digits(wanted) || (dial !== '' && digits(dial) + digits(got) === digits(wanted));
}
