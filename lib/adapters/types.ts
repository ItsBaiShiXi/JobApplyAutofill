// adapter 和字段匹配共用的类型。
// adapter 只管定位和读题（collectFields 等），写值一律走 lib/engine/。

import type { Suggestions } from '@/lib/engine/suggest';
import type { ProfileKey } from '@/lib/mapping/profileValue';
import type { KnownAts } from './ats';

export type AtsId = KnownAts | 'generic';

export type FieldKind = 'text' | 'textarea' | 'select' | 'combobox' | 'radio' | 'checkbox' | 'file' | 'date';

export interface FieldDescriptor {
  /** 要写的元素：输入框 / 原生 select / react-select 的输入框；单选组和多选组是外层的 fieldset */
  el: Element;
  label: string; // labelFor(el) 的结果，已去掉末尾的必填星号
  description?: string; // 题目下方的说明文字，只给 LLM 和 Review 看，规则不用
  kind: FieldKind;
  required: boolean;
  /** 可以多选（一组 checkbox、多选的 react-select、<select multiple>）：规则不填，交给 Review */
  multiple?: boolean;
  /** 原生 select、单选组、多选组的选项文字；react-select 由引擎的 readOptions 打开菜单再读 */
  options?: string[];
  /** 单选组 / 多选组里的各个 input，顺序和 options 一致 */
  inputs?: HTMLInputElement[];
  /** 输入框 autocomplete 属性里的字段名（小写，如 "given-name"）；on / off 不算 */
  autocomplete?: string;
  /** adapter 按稳定的选择器直接认出来的字段（PLAN 里的 knownFields）；fieldMatcher 最优先用 */
  profileKey?: ProfileKey;
  /** 文本框输入后要从页面的联想列表里挑一项才算数（Lever 的 Current location）：列表在哪、每一项怎么找 */
  suggestions?: Suggestions;
  /**
   * 页面读完上传的简历后会改写这道题（Lever 的简历解析无条件覆盖地点）：等页面读完简历再填，
   * 读完时这道题已经有值（解析出来的）就保留
   */
  afterResumeParse?: true;
}

export interface JobMeta {
  company: string;
  title: string;
  location?: string;
  jdText?: string;
}

export interface AtsAdapter {
  id: AtsId;
  detect(url: URL, doc: Document): boolean;
  /** 是申请表还是只有 JD 的页面 */
  isApplicationForm(doc: Document): boolean;
  getJobMeta(doc: Document): JobMeta;
  resumeInput(doc: Document): HTMLInputElement | null;
  coverLetterInput?(doc: Document): HTMLInputElement | null;
  /** 申请表里所有可见的题（包括文件框），给 fieldMatcher、LLM 和 FillReport 用 */
  collectFields(doc: Document): FieldDescriptor[];
  /** 页面还在读刚上传的简历（Lever 的简历解析）：afterResumeParse 的题要等它变成 false */
  resumeParsing?(doc: Document): boolean;
  /** 多步表单（Workday）：切到下一步时回调，返回取消监听的函数 */
  onStepChange?(cb: () => void): () => void;
}
