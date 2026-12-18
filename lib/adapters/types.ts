// adapter 和字段匹配共用的类型。AtsAdapter 接口在写第一个 adapter（Greenhouse）时加。

export type FieldKind = 'text' | 'textarea' | 'select' | 'combobox' | 'radio' | 'checkbox' | 'file' | 'date';

export interface FieldDescriptor {
  el: Element;
  label: string; // labelFor(el) 的结果，已去掉末尾的必填星号
  description?: string; // 题目下方的说明文字，只给 LLM 和 Review 看，规则不用
  kind: FieldKind;
  required: boolean;
  options?: string[]; // 原生 select / radio 的选项文字；react-select 等 combobox 由引擎的 readOptions 打开菜单再读
  profileKey?: string; // 匹配到的 profile 路径，如 "personal.email"
}
