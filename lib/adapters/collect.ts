// 和 ATS 无关的读题工具：在一个表单里找出所有要答的题，读题目、说明、必填、选项。
// 各家 adapter 用 CollectHooks 补上自己的规矩（跳过哪些框、哪些字段直接认得出来）。
// 只读 DOM，不写值。按无障碍语义读：说明文字看 aria-describedby，必填看 required / aria-required，
// 单选 / 多选组的题目看 fieldset 的 legend。

import { cleanLabel, labelFor, visibleText } from '@/lib/engine/labelFor';
import { isReactSelectInput, isReactSelectMulti, nativeSelectOptions, select2Widget } from '@/lib/engine/select';
import type { ProfileKey } from '@/lib/mapping/profileValue';
import type { FieldDescriptor, FieldKind } from './types';

export type FormControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export type CollectHooks = {
  /** 不收集的控件（返回 true 跳过） */
  skip?(el: FormControl): boolean;
  /** 题目文字；返回 undefined 时用 labelFor */
  label?(el: Element): string | undefined;
  /** 单选 / 多选组里每个选项的文字；返回 undefined 时用 labelFor */
  optionLabel?(input: HTMLInputElement): string | undefined;
  /** aria-describedby 读不到说明时的后备 */
  description?(el: Element): string | undefined;
  /** 按稳定选择器直接认出来的字段 */
  profileKey?(el: FormControl): ProfileKey | undefined;
  /** 单选 / 多选组的外层：没有 fieldset / role=group 的表单（Lever）由 adapter 指出每道题的容器 */
  group?(input: HTMLInputElement): Element | null;
  /** 页面只用视觉标记（星号）表示必填、没写 required 的控件：返回 true 算必填 */
  required?(el: Element): boolean;
};

const NOT_A_FIELD = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
const GROUP = 'fieldset, [role=radiogroup], [role=group]';

/**
 * 对所有人都隐藏的控件不收集：hidden / inert / aria-hidden 的祖先、display:none、visibility:hidden。
 * react-select 旁边的隐藏必填占位框、蜜罐字段都是 aria-hidden。
 * 只是视觉上藏起来的（visually-hidden 的文件框）不算隐藏，屏幕阅读器还能用到它。
 * Select2 包装的原生 select 本身是 aria-hidden，看旁边画出来的那个控件
 */
export function isHiddenField(el: Element): boolean {
  const widget = select2Widget(el);
  if (widget) return isHiddenField(widget);
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return true;
  if (typeof el.checkVisibility === 'function') return !el.checkVisibility({ visibilityProperty: true });
  return false;
}

/** 必填：required 或 aria-required="true"（组和自定义控件只能用后者） */
export function isRequired(el: Element | null): boolean {
  return el !== null && (el.hasAttribute('required') || el.getAttribute('aria-required') === 'true');
}

/**
 * 说明文字：aria-describedby 指向的元素 + aria-description。
 * 跳过错误提示（aria-errormessage、*-error）和 react-select 的占位文字（*-placeholder）
 */
export function descriptionFor(el: Element): string | undefined {
  const errorId = el.getAttribute('aria-errormessage');
  const ids = (el.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId && !/-(error|placeholder)$/.test(id));
  const parts = ids.map((id) => el.ownerDocument.getElementById(id)).map((node) => (node ? visibleText(node) : ''));
  parts.push(el.getAttribute('aria-description') ?? '');
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  return text || undefined;
}

/** autocomplete 属性里的字段名：最后一个 token（前面可能有 section-x、shipping、work 之类）；on / off 不算 */
export function autocompleteToken(el: Element): string | undefined {
  const tokens = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter((t) => t && t !== 'webauthn');
  const name = tokens.at(-1);
  return name && name !== 'on' && name !== 'off' ? name : undefined;
}

function kindOf(el: FormControl): FieldKind {
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  if (el.getAttribute('role') === 'combobox') return 'combobox';
  switch (el.type) {
    case 'file':
      return 'file';
    case 'checkbox':
      return 'checkbox';
    case 'radio':
      return 'radio';
    case 'date':
    case 'month':
    case 'week':
    case 'datetime-local':
      return 'date';
    default:
      return 'text';
  }
}

/** 单选 / 多选组：同一个外层组（没有就是整个表单）里 name 相同的同类 input */
function choiceGroup(
  input: HTMLInputElement,
  root: Element,
  hooks: CollectHooks,
): { container: Element | null; inputs: HTMLInputElement[] } {
  const container = input.closest(GROUP) ?? hooks.group?.(input) ?? null;
  if (!input.name) return { container, inputs: [input] };
  const scope = container ?? root;
  const inputs = Array.from(scope.querySelectorAll<HTMLInputElement>(`input[type=${input.type}]`)).filter(
    (other) => other.name === input.name && !other.disabled && !isHiddenField(other),
  );
  return { container, inputs };
}

/** 收集 root 里所有要答的题，按页面顺序 */
export function collectFields(root: Element, hooks: CollectHooks = {}): FieldDescriptor[] {
  const fields: FieldDescriptor[] = [];
  const grouped = new Set<Element>();

  const labelOf = (el: Element) => cleanLabel(hooks.label?.(el) ?? labelFor(el));
  const optionOf = (input: HTMLInputElement) => cleanLabel(hooks.optionLabel?.(input) ?? labelFor(input));
  const requiredByHook = (el: Element | null) => el !== null && (hooks.required?.(el) ?? false);
  const describe = (el: Element, label: string) => {
    const text = descriptionFor(el) ?? hooks.description?.(el);
    return text && text !== label ? { description: text } : {};
  };

  for (const el of root.querySelectorAll<FormControl>('input, textarea, select')) {
    if (grouped.has(el)) continue;
    if (el instanceof HTMLInputElement && NOT_A_FIELD.has(el.type)) continue;
    if (el.disabled || hooks.skip?.(el) || isHiddenField(el)) continue;

    const kind = kindOf(el);
    if (el instanceof HTMLInputElement && (kind === 'radio' || kind === 'checkbox')) {
      const { container, inputs } = choiceGroup(el, root, hooks);
      // 一个单独的 checkbox（“我同意……”）按普通字段处理；radio 总是成组
      if (kind === 'radio' || inputs.length > 1) {
        for (const input of inputs) grouped.add(input);
        const target = container ?? el;
        const label = container ? labelOf(container) : '';
        fields.push({
          el: target,
          label,
          ...describe(target, label),
          kind,
          required: isRequired(container) || inputs.some((input) => isRequired(input)) || requiredByHook(target),
          ...(kind === 'checkbox' ? { multiple: true } : {}),
          options: inputs.map(optionOf),
          inputs,
        });
        continue;
      }
    }

    const label = labelOf(el);
    const multiple = el instanceof HTMLSelectElement ? el.multiple : isReactSelectInput(el) && isReactSelectMulti(el);
    const autocomplete = autocompleteToken(el);
    const profileKey = hooks.profileKey?.(el);
    fields.push({
      el,
      label,
      ...describe(el, label),
      kind,
      // 文件框的必填写在外层的上传组上
      required: isRequired(el) || (kind === 'file' && isRequired(el.closest(GROUP))) || requiredByHook(el),
      ...(multiple ? { multiple } : {}),
      ...(el instanceof HTMLSelectElement ? { options: nativeSelectOptions(el) } : {}),
      ...(autocomplete ? { autocomplete } : {}),
      ...(profileKey ? { profileKey } : {}),
    });
  }
  return fields;
}
