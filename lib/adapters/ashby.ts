// Ashby 申请表：jobs.ashbyhq.com/<公司>/<岗位 uuid>/application（React SPA；Overview 页不带 /application，没有表单）。
// 选择器以 fixtures/ashby/ 里的真实页面为准，见 PLAN.md「ATS adapter 设计 → Ashby」。
// 只管定位和读题，写值一律走 lib/engine/。
//
// 页面结构：没有 <form>。申请表和问卷（EEO）各是一个 .ashby-application-form-container；
// 每道题的外层是 [data-field-path]（值是 Ashby 题目定义里的 path：系统字段 "_systemfield_name"，其余多是 UUID），
// 题目是里面的 label.ashby-application-form-question-title，必填只体现在它的 CSS Modules class
// "_required_<hash>" 上（星号是 CSS 画的）。class 名只用稳定的 ashby-application-form-*。

import { cleanLabel, labelFor, visibleText } from '@/lib/engine/labelFor';
import type { ProfileKey } from '@/lib/mapping/profileValue';
import { atsFromUrl } from './ats';
import { collectFields, isHiddenField } from './collect';
import type { AtsAdapter, FieldDescriptor, JobMeta } from './types';

const CONTAINER = '.ashby-application-form-container';
// 提交成功后代替申请表出现的那一块（文字是公司自己写的，容器的 class 是固定的：Ashby 给公司写自定义 CSS 用）
const SUCCESS = '.ashby-application-form-success-container';
const ENTRY = `${CONTAINER} [data-field-path]`;
const TITLE = '.ashby-application-form-question-title';
const DESCRIPTION = '.ashby-application-form-question-description';
// Yes/No 题：两个 button[data-option=yes|no]（aria-pressed 表示选中），外加一个藏起来的 checkbox（不收集）
const YES_NO = '.ashby-application-form-input-yesno';
// 多选题（MultiValueSelect）：fieldset 里一串 checkbox，name 是各自的选项文字（不能按 name 分组）。
// 同意类题（仲裁协议、“I confirm I have read the above.”）是只有一个选项的多选组，照单个 checkbox 收
const CHECKBOX = 'input[type=checkbox]';
// 日期题是 react-datepicker 的文本框，"Pick date..."；页面收 MM/DD/YYYY（写 2027-01-01 会被当成 UTC，变成前一天）
const DATE = 'input.ashby-application-form-input-date';

// 按 path 直接认得出来的字段（PLAN 里的 knownFields）。EEO 的 race 一题里同时问 race 和是不是 Hispanic
// （选项 "Hispanic or Latino"、"Asian (Not Hispanic or Latino)"……），和 Lever 一样按 eeo.raceEthnicity 答。
// 地点是 ARIA combobox，联想写成 "San Francisco, California, United States"
const KNOWN_FIELDS: ReadonlyMap<string, ProfileKey> = new Map<string, ProfileKey>([
  ['_systemfield_name', 'personal.fullName'],
  ['_systemfield_email', 'personal.email'],
  ['_systemfield_location', 'personal.location.cityState'],
  ['_systemfield_eeoc_gender', 'eeo.gender'],
  ['_systemfield_eeoc_race', 'eeo.raceEthnicity'],
  ['_systemfield_eeoc_veteran_status', 'eeo.veteran'],
]);

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const textOf = (el: Element | null | undefined) => (el ? cleanLabel(visibleText(el)) : '');
const entryOf = (el: Element) => el.closest('[data-field-path]');

const title = (entry: Element | null) => textOf(entry?.querySelector(TITLE));

function description(entry: Element | null): string | undefined {
  const node = entry?.querySelector(DESCRIPTION);
  return (node && squash(visibleText(node))) || undefined;
}

/** 题目 label 上的 _required_<hash> class（CSS Modules 按本地类名 "required" 生成） */
function titleRequired(entry: Element | null): boolean {
  const label = entry?.querySelector(TITLE);
  return label ? Array.from(label.classList).some((c) => c.startsWith('_required_')) : false;
}

/** 题目、说明、必填：每道题都从外层读 */
function question(entry: Element): Pick<FieldDescriptor, 'label' | 'description' | 'required'> {
  const label = title(entry);
  const text = description(entry);
  return { label, ...(text && text !== label ? { description: text } : {}), required: titleRequired(entry) };
}

/** Yes/No 题：按钮组当单选题（visibleText 跳过 button，选项文字直接取 textContent） */
function yesNoField(entry: Element, group: Element): FieldDescriptor | undefined {
  const buttons = Array.from(group.querySelectorAll<HTMLElement>('button[aria-pressed]'));
  if (buttons.length === 0 || isHiddenField(group)) return undefined;
  const options = buttons.map((button) => squash(button.textContent ?? ''));
  return { el: group, ...question(entry), kind: 'radio', options, buttons };
}

/** 多选题：整组算一道题，选项文字在各自的 label[for] 里 */
function checkboxGroupField(entry: Element, inputs: HTMLInputElement[]): FieldDescriptor {
  const el = entry.querySelector('fieldset') ?? entry;
  return { el, ...question(entry), kind: 'checkbox', multiple: true, options: inputs.map((i) => labelFor(i)), inputs };
}

function entryFields(entry: Element): FieldDescriptor[] {
  const yesNo = entry.querySelector(YES_NO);
  if (yesNo) return [yesNoField(entry, yesNo)].filter((f) => f !== undefined);
  const checkboxes = Array.from(entry.querySelectorAll<HTMLInputElement>(CHECKBOX)).filter(
    (input) => !input.disabled && !isHiddenField(input),
  );
  if (checkboxes.length > 1) return [checkboxGroupField(entry, checkboxes)];
  return collectFields(entry, {
    label: (el) => title(entryOf(el)) || undefined,
    description: (el) => description(entryOf(el)),
    required: (el) => titleRequired(entryOf(el)),
  });
}

function collect(doc: Document): FieldDescriptor[] {
  const fields: FieldDescriptor[] = [];
  for (const entry of doc.querySelectorAll(ENTRY)) {
    const profileKey = KNOWN_FIELDS.get(entry.getAttribute('data-field-path') ?? '');
    for (const field of entryFields(entry)) {
      const date = field.el.matches(DATE) ? { kind: 'date' as const, dateFormat: 'MM/DD/YYYY' as const } : {};
      fields.push({ ...field, ...date, ...(profileKey ? { profileKey } : {}) });
    }
  }
  return fields;
}

function jobMeta(doc: Document): JobMeta {
  // <title> 是 "<岗位> @ <公司>"，岗位另在 h1.ashby-job-posting-heading 里
  const pageTitle = squash(doc.title);
  let jobTitle = textOf(doc.querySelector('h1.ashby-job-posting-heading'));
  const at = pageTitle.lastIndexOf(' @ ');
  const company = at > 0 ? pageTitle.slice(at + 3) : '';
  if (!jobTitle && at > 0) jobTitle = pageTitle.slice(0, at);
  // 左栏一节一节是 <h2>标题</h2><p>值</p>，地点在 "Location" 那节（多个地点用 "; " 隔开）
  const sections = doc.querySelectorAll('.ashby-job-posting-left-pane h2');
  const heading = Array.from(sections).find((h) => squash(h.textContent ?? '') === 'Location');
  const location = squash(heading?.nextElementSibling?.textContent ?? '');
  // 申请页上没有 JD（在 Overview 页上）
  return { company: company.trim(), title: jobTitle.trim(), ...(location ? { location } : {}) };
}

export const ashby: AtsAdapter = {
  id: 'ashby',
  detect: (url) => atsFromUrl(url) === 'ashby',
  isApplicationForm: (doc) => doc.querySelector(CONTAINER) !== null,
  getJobMeta: jobMeta,
  // 顶部还有一个 "Autofill from resume" 上传框（不在表单容器里），那个会让 Ashby 解析简历、改写字段，不用它
  resumeInput: (doc) =>
    doc.querySelector<HTMLInputElement>(`${CONTAINER} [data-field-path="_systemfield_resume"] input[type=file]`),
  collectFields: collect,
  submitted: (doc) => doc.querySelector(SUCCESS) !== null,
};
