// Lever 申请表：jobs.lever.co/<公司>/<岗位 id>/apply（岗位页本身没有表单，点 Apply 才整页跳到 /apply）。
// 选择器以 fixtures/lever/ 里的真实页面为准，见 PLAN.md「ATS adapter 设计 → Lever」。
// 只管定位和读题，写值一律走 lib/engine/。
//
// 页面结构：每道题是一个 .application-question（标准题是 <li>，EEO 题是 <div>），
// 题目在 .application-label 里（自定义题在它里面的 .text），必填是题目后面的 <span class="required">✱</span>。
// 标准题用 <label> 包住题目和输入框；自定义题（cards[<uuid>][fieldN]）的单选 / 多选组没有 fieldset，
// 选项是一串 name 相同的 input，题目要回到 .application-question 上找。

import { cleanLabel, visibleText } from '@/lib/engine/labelFor';
import type { ProfileKey } from '@/lib/mapping/profileValue';
import { atsFromUrl } from './ats';
import { collectFields, type FormControl } from './collect';
import type { AtsAdapter, FieldDescriptor, JobMeta } from './types';

const FORM = 'form#application-form';
const QUESTION = '.application-question';

// 按 name 直接认得出来的字段（PLAN 里的 knownFields）。urls[Other]（"Other website"）不知道是哪个链接，不收。
// eeo[race] 一题里同时问 race 和是不是 Hispanic（选项 "Hispanic or Latino"、"Asian (Not Hispanic or Latino)"……）。
// 残障表的签名栏由我决定代签：Name 签全名，Date 填今天（MM/DD/YYYY，和页面上的占位提示一致）
const KNOWN_FIELDS: ReadonlyMap<string, ProfileKey> = new Map<string, ProfileKey>([
  ['name', 'personal.fullName'],
  ['email', 'personal.email'],
  ['phone', 'personal.phone'],
  ['location', 'personal.location.cityState'],
  ['org', 'experience.current.company'],
  ['urls[LinkedIn]', 'links.linkedin'],
  ['urls[GitHub]', 'links.github'],
  ['urls[Portfolio]', 'links.portfolio'],
  ['eeo[gender]', 'eeo.gender'],
  ['eeo[race]', 'eeo.raceEthnicity'],
  ['eeo[veteran]', 'eeo.veteran'],
  ['eeo[disability]', 'eeo.disability'],
  ['eeo[disabilitySignature]', 'personal.fullName'],
  ['eeo[disabilitySignatureDate]', 'meta.today'],
]);

// 不收集：代词题里的 “Custom” 勾选框（没有 name，只是用来展开下面的文本框）和那个文本框；
// 提交时才出现的 hCaptcha 应答框
const SKIP_ID = /^custom-?pronouns(Option|TextField)$/i;
const SKIP_NAME = /^(h-captcha|g-recaptcha)-response\b/;

// 残障自我认定表（CC-305）选了答案后才出现的签名栏，题目只有 "Name" / "Date"。
// 题目前加上来历，浮层和 Review 里看得出这是签名；填什么由 KNOWN_FIELDS 按 name 决定
const SIGNATURE = '#disabilitySignatureSection';

const formOf = (doc: Document) => doc.querySelector<HTMLFormElement>(FORM);
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const textOf = (el: Element | null | undefined) => (el ? cleanLabel(visibleText(el)) : '');

/** 一道题的题目：.application-label（自定义题取里面的 .text，不带说明）；没有返回 undefined */
function questionLabel(el: Element): string | undefined {
  const question = el.closest(QUESTION);
  const label = question?.querySelector('.application-label');
  if (!label) return undefined;
  const text = textOf(label.querySelector(':scope > .text') ?? label);
  if (!text) return undefined;
  return el.closest(SIGNATURE) ? `Disability self-identification signature: ${text}` : text;
}

// Current location 是联想输入框：输入后 Lever 搜索地点，列表项是 .dropdown-results 里的 .dropdown-location，
// 按 mousedown 选中（同时写进隐藏的 selectedLocation）。不从列表里挑，失焦时 Lever 会清空输入框。
// 上传简历后 Lever 的简历解析会无条件覆盖 selectedLocation，所以等解析完再填（见 PARSING）
function withSuggestions(field: FieldDescriptor): FieldDescriptor {
  if (!(field.el instanceof HTMLInputElement) || !field.el.classList.contains('location-input')) return field;
  const list = field.el.closest(QUESTION)?.querySelector('.dropdown-results');
  return list ? { ...field, suggestions: { list, item: '.dropdown-location' }, afterResumeParse: true } : field;
}

// 上传简历后 Lever 把它发到 /parseResume 解析（parseResume.js），解析期间显示这个提示，结束时隐藏它，
// 再回填没被碰过的框。提示平时由 CSS 藏着，Lever 用 jQuery 的 show() / hide() 切换，
// 也就是行内样式 display: inline / none
const PARSING = '.resume-upload-working';

function resumeParsing(doc: Document): boolean {
  const note = formOf(doc)?.querySelector<HTMLElement>(PARSING);
  if (!note) return false;
  if (typeof note.checkVisibility === 'function') return note.checkVisibility();
  return note.style.display !== '' && note.style.display !== 'none'; // jsdom 没有 checkVisibility，也不算样式表
}

function collect(doc: Document): FieldDescriptor[] {
  const form = formOf(doc);
  if (!form) return [];
  const fields = collectFields(form, {
    skip: (el: FormControl) => SKIP_ID.test(el.id) || SKIP_NAME.test(el.name),
    // 标准题的 <label> 里还包着上传按钮的文字（"ATTACH RESUME/CV"、"Analyzing resume..."），只取题目那一块
    label: questionLabel,
    // 代词题的说明在选项下面的 <p class="description">
    description: (el) => {
      const node = el.closest(QUESTION)?.querySelector('p.description');
      return (node && squash(visibleText(node))) || undefined;
    },
    profileKey: (el: FormControl) => KNOWN_FIELDS.get(el.name),
    group: (input) => input.closest(QUESTION),
    // 简历上传框没有 required 属性，只有题目后面的 ✱
    required: (el) => Boolean(el.closest(QUESTION)?.querySelector('.application-label .required')),
  });
  return fields.map(withSuggestions);
}

function jobMeta(doc: Document): JobMeta {
  // <title> 是 "<公司> - <岗位>"，岗位在 .posting-header 的 h2 里
  const pageTitle = squash(doc.title);
  let title = textOf(doc.querySelector('.posting-header h2'));
  let company = '';
  const suffix = title ? ` - ${title}` : '';
  if (suffix && pageTitle.endsWith(suffix)) company = pageTitle.slice(0, -suffix.length);
  // 后备：左上角 logo 的 alt（"Wealthfront logo"），再不行按第一个 " - " 拆标题
  company ||= (doc.querySelector('.main-header-logo img')?.getAttribute('alt') ?? '').replace(/\s+logo$/i, '');
  const dash = pageTitle.indexOf(' - ');
  if (dash > 0) {
    company ||= pageTitle.slice(0, dash);
    title ||= pageTitle.slice(dash + 3);
  }
  // 多个地点写成 "Palo Alto, CA / New York City, NY / ……"
  const location = textOf(doc.querySelector('.posting-header .posting-categories .location')).replace(/\s*\/$/, '');
  // /apply 页上没有 JD（在不带 /apply 的岗位页上）
  return { company: company.trim(), title: title.trim(), ...(location ? { location } : {}) };
}

export const lever: AtsAdapter = {
  id: 'lever',
  detect: (url) => atsFromUrl(url) === 'lever',
  isApplicationForm: (doc) => formOf(doc) !== null,
  getJobMeta: jobMeta,
  resumeInput: (doc) => formOf(doc)?.querySelector<HTMLInputElement>('input[type=file][name=resume]') ?? null,
  resumeParsing,
  collectFields: collect,
};
