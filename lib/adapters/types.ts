// adapter 和字段匹配共用的类型。
// adapter 只管定位和读题（collectFields 等），写值一律走 lib/engine/。

import type { Suggestions } from '@/lib/engine/suggest';
import type { EducationSlot, ExperienceSlot, ProfileKey } from '@/lib/mapping/profileValue';
import type { KnownAts } from './ats';

export type AtsId = KnownAts | 'generic';

export type FieldKind = 'text' | 'textarea' | 'select' | 'combobox' | 'radio' | 'checkbox' | 'file' | 'date';

/** 要点 Add 才出现输入块的那几类（Workday 的 Work Experience、Education） */
export type EntryList = 'experience' | 'education';

/**
 * 经历 / 教育块里的一项：哪一类、哪一块（块的元素）、块里的哪一项。块对的是 profile 里的哪一条由 Fill 定
 * （lib/fill/entries.ts），adapter 不知道 profile
 */
export type EntrySlot =
  | { list: 'experience'; block: Element; slot: ExperienceSlot }
  | { list: 'education'; block: Element; slot: EducationSlot };

/** 页面上的一类块：已有的块，和加一块的按钮 */
export interface EntrySection {
  list: EntryList;
  /** 页面上的名字（"Work Experience"），浮层里说明用 */
  name: string;
  /** 已有的块，按页面顺序 */
  blocks: Element[];
  /** Add / Add Another；没有就加不了 */
  add: HTMLElement | null;
}

/** 文本框形式的日期选择器要的格式（<input type=date> 自己就是 YYYY-MM-DD，不用写） */
export type DateFormat = 'MM/DD/YYYY';

export interface FieldDescriptor {
  /**
   * 要写的元素：输入框 / 原生 select / react-select 的输入框 / 按钮形式的下拉框（Workday 的 button[aria-haspopup=listbox]，kind 是 select）/
   * Workday 的搜索选择框（selectinput，kind 是 combobox）/ Workday 的分段日期（role=group，kind 是 date）；
   * 单选组和多选组是外层的 fieldset，按钮组是放按钮的容器
   */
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
  /**
   * 按钮组形式的单选（kind 是 radio），顺序和 options 一致：Ashby 的 Yes/No 是按钮，按下的 aria-pressed="true"；
   * Workable 的单选是 role=radio 的元素，选中的 aria-checked="true"
   */
  buttons?: HTMLElement[];
  /** 文本框形式的日期选择器（Ashby 的 react-datepicker，kind 是 date）：写成这个格式 */
  dateFormat?: DateFormat;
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
  /** 经历 / 教育块里的题（Workday）：profileKey 由 Fill 按块对上的那一条定；不交给规则和 Claude */
  entry?: EntrySlot;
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
  /** 页面上已经传好的简历的文件名（Workday 的上传框能传好几个文件，上次传的会留着）：有就不再传，免得传两份 */
  attachedResume?(doc: Document): string | undefined;
  /** 申请表里所有可见的题（包括文件框），给 fieldMatcher、LLM 和 FillReport 用 */
  collectFields(doc: Document): FieldDescriptor[];
  /** 页面还在读刚上传的简历（Lever 的简历解析）：afterResumeParse 的题要等它变成 false */
  resumeParsing?(doc: Document): boolean;
  /**
   * 上传简历后文件框里有这个文件就算传上了，不等页面显示文件名（Generic 兜底：页面五花八门，
   * 原生文件框的文件名是浏览器自己画的，不在 DOM 文字里）。各家专门的 adapter 不设，要看到页面收下
   */
  trustFileInput?: true;
  /**
   * 多步表单（Workday，各步之间网址不变）：切到另一步时回调（同一步里页面重画不算），返回取消监听的函数。
   * content script 收到后重新挂浮层；这一页上点过 Fill 的，新的一步自动再填（Next 永远由我点）
   */
  onStepChange?(doc: Document, cb: () => void): () => void;
  /** 多步表单现在是哪一步（"My Experience"）：投递记录按步分开存，这一步再 Fill 只换掉这一步的结果 */
  stepName?(doc: Document): string | undefined;
  /**
   * 页面现在显示着“提交成功”（网址不变的 Ashby、Workday）：我点了 Submit 之后靠它把岗位标成 submitted（lib/fill/submitWatch.ts）。
   * 不设的按通用的办法认：出现了成功的字、而且申请表不见了
   */
  submitted?(doc: Document): boolean;
  /**
   * 岗位页上写着我哪天投过（Workday 的 “You applied for this job on …”），返回 "YYYY-MM-DD"。
   * 提交的当下没认出来的靠它补：打开这一页时，填过、没标 submitted 的标上
   */
  appliedOn?(doc: Document): string | undefined;
  /** 要点 Add 才出现输入块的经历 / 教育（Workday）：Fill 按 profile 的条数补够块再填 */
  entrySections?(doc: Document): EntrySection[];
}
