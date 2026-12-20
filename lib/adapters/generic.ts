// Generic 兜底：没有专门 adapter 的 ATS（Workable、JazzHR、Breezy……）。不自动挂：
// 我在申请页上点工具栏图标里的 “Fill this page”，background 才把 generic 的 content script 注进这个标签页（activeTab）。
// 不认识页面结构，只按无障碍语义和常见写法读题（collectFields + 下面几条补丁），能填多少算多少，没填的在浮层里列出来。
// 写法以 fixtures/generic/ 里的真实页面为准，见 PLAN.md「ATS adapter 设计 → Generic 兜底」。
// 只管定位和读题，写值一律走 lib/engine/。

import { cleanLabel, labelFor, visibleText } from '@/lib/engine/labelFor';
import { normText } from '@/lib/engine/pickOption';
import { collectFields, descriptionFor, isHiddenField, isRequired, type CollectHooks } from './collect';
import type { AtsAdapter, FieldDescriptor, JobMeta } from './types';

const CONTROLS = 'input:not([type=hidden]), select, textarea, [role=combobox], [role=radio]';
// 页头、导航、页脚里的框（站内搜索、订阅邮件）不是申请表的题；表单、正文、对话框里面的页头页脚不算。
// 搜索区（role=search，常是页头里的一个 <form>）在哪都不算
const PAGE_CHROME = 'nav, header, footer, [role=navigation], [role=banner], [role=contentinfo]';
const SEARCH = '[role=search]';
const CONTENT = 'form, [role=form], main, [role=main], article, dialog, [role=dialog]';
// Cookie 横幅的设置面板里有一排开关
const COOKIE_BANNER = '#onetrust-consent-sdk, #CybotCookiebotDialog, [id*="cookie" i], [class*="cookie" i]';
// 人机验证（reCAPTCHA、hCaptcha、Turnstile）往页面里放的回填框
const CAPTCHA = /^(g-recaptcha-response|h-captcha-response|cf-turnstile-response)\b/;
// 题目旁边的必填星号
const STAR = /[*✱]\s*$/;

const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const isControl = (el: Element) =>
  el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
const hasControl = (el: Element) => el.matches(CONTROLS) || el.querySelector(CONTROLS) !== null;

/** 不是申请表里的题：密码、站内搜索、人机验证、Cookie 设置、页头页脚里的框 */
function notAQuestion(el: Element): boolean {
  if (el instanceof HTMLInputElement && (el.type === 'password' || el.type === 'search')) return true;
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && (CAPTCHA.test(el.name) || CAPTCHA.test(el.id))) {
    return true;
  }
  if (el.closest(COOKIE_BANNER) || el.closest(SEARCH)) return true;
  const chrome = el.closest(PAGE_CHROME);
  return chrome !== null && chrome.closest(CONTENT) === null;
}

/** 写明了的题目：aria-labelledby、aria-label、<label>（for 或包着它） */
function hasOwnLabel(input: HTMLInputElement): boolean {
  return (
    input.hasAttribute('aria-labelledby') ||
    input.hasAttribute('aria-label') ||
    (input.labels?.length ?? 0) > 0 ||
    input.closest('label') !== null
  );
}

/**
 * 选项框后面紧跟着的文字（Breezy：`<li><input type=checkbox><span>Yes</span></li>`），碰到下一个控件就停；
 * 框单独包在一层里时往外找一层。labelFor 找的是前面的文字，对勾选框来说那是题目或别的提示
 */
function followingText(input: Element): string {
  let node: Element = input;
  for (let depth = 0; depth < 2; depth++) {
    let text = '';
    for (let sib = node.nextSibling; sib; sib = sib.nextSibling) {
      if (sib instanceof Element && hasControl(sib)) break;
      text += visibleText(sib);
    }
    const label = cleanLabel(text);
    if (label) return label;
    const parent = node.parentElement;
    if (!parent || parent.querySelectorAll(CONTROLS).length > 1) return '';
    node = parent;
  }
  return '';
}

/** 组里第一个控件之前的文字（JazzHR：`<div><label>题目</label><label><input>选项</label>…</div>`） */
function leadingText(container: Element): string {
  let text = '';
  for (const child of container.children) {
    if (hasControl(child)) break;
    text += visibleText(child);
  }
  return cleanLabel(text);
}

/** 勾选框没写明题目时取它后面的文字；没有 fieldset 的组先按 labelFor 找组前面的题目，再看组里开头 */
function questionLabel(el: Element): string | undefined {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    return hasOwnLabel(el) ? undefined : followingText(el) || undefined;
  }
  if (isControl(el)) return undefined;
  return labelFor(el) || leadingText(el) || undefined;
}

/** 同名的一组 checkbox / radio 没有 fieldset 包着时（Breezy），找刚好把它们都包住的那一层 */
function nameGroup(input: HTMLInputElement): Element | null {
  if (!input.name) return null;
  const same = Array.from(input.ownerDocument.querySelectorAll<HTMLInputElement>(`input[type=${input.type}]`)).filter(
    (other) => other.name === input.name && other.form === input.form,
  );
  if (same.length < 2) return null;
  let node = input.parentElement;
  for (let depth = 0; node && depth < 6; depth++) {
    const container: Element = node;
    if (same.every((other) => container.contains(other))) return container;
    node = node.parentElement;
  }
  return null;
}

/**
 * 只用星号表示的必填（JazzHR：`<label>First Name<i class="asterisk">*</i></label>`，框上没有 required）。
 * 看框的 <label>、aria-labelledby、前面紧挨着的那段文字；组看它第一个元素（JazzHR 的题目 label）
 */
function starred(el: Element): boolean {
  const sources: Element[] = [];
  if (isControl(el)) sources.push(...Array.from((el as HTMLInputElement).labels ?? []));
  for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) {
    const node = el.ownerDocument.getElementById(id);
    if (node) sources.push(node);
  }
  const before = el.previousElementSibling;
  if (before && !hasControl(before)) sources.push(before);
  const first = isControl(el) ? null : el.firstElementChild;
  if (first && !hasControl(first)) sources.push(first);
  // textContent 而不是 visibleText：星号常是 aria-hidden 的
  return sources.some((node) => STAR.test(squash(node.textContent)));
}

const HOOKS: CollectHooks = {
  skip: notAQuestion,
  label: questionLabel,
  optionLabel: (input) => (hasOwnLabel(input) ? undefined : followingText(input) || undefined),
  group: nameGroup,
  required: starred,
};

/**
 * 名字各不相同、挨在一起的一串 checkbox（JazzHR 的多选题：每个选项一个 name，题目是组里第一个 <label>）：
 * 合成一道多选题。组里开头没有题目的（几个并排的同意框）不合，还是一个个的单独 checkbox
 */
function mergeCheckboxRuns(fields: FieldDescriptor[]): FieldDescriptor[] {
  const runs = new Map<Element, FieldDescriptor[]>();
  for (const field of fields) {
    if (field.kind !== 'checkbox' || field.inputs || !(field.el instanceof HTMLInputElement)) continue;
    const container = (field.el.closest('label') ?? field.el).parentElement;
    if (container) runs.set(container, [...(runs.get(container) ?? []), field]);
  }
  const replaced = new Map<FieldDescriptor, FieldDescriptor | undefined>();
  for (const [container, members] of runs) {
    const [first] = members;
    if (!first || members.length < 2) continue;
    const label = leadingText(container);
    const controls = Array.from(container.querySelectorAll('input:not([type=hidden]), select, textarea')).filter(
      (el) => !isHiddenField(el),
    );
    if (!label || controls.length !== members.length) continue;
    replaced.set(first, {
      el: container,
      label,
      kind: 'checkbox',
      required: members.some((m) => m.required) || starred(container),
      multiple: true,
      options: members.map((m) => m.label),
      inputs: members.map((m) => m.el as HTMLInputElement),
    });
    for (const member of members.slice(1)) replaced.set(member, undefined);
  }
  return fields.flatMap((field) => {
    if (!replaced.has(field)) return [field];
    const group = replaced.get(field);
    return group ? [group] : [];
  });
}

/** 选项正好是 Yes / No 的一组 checkbox（Breezy 的是非题）：其实是单选，按单选题答 */
function yesNoAsRadio(field: FieldDescriptor): FieldDescriptor {
  if (field.kind !== 'checkbox' || field.inputs?.length !== 2) return field;
  const options = (field.options ?? []).map(normText).sort();
  if (options.join('|') !== 'no|yes') return field;
  const radio: FieldDescriptor = { ...field, kind: 'radio' };
  delete radio.multiple;
  return radio;
}

/** role=radio 自己的文字：aria-labelledby 里去掉组的题目（Workable 两个都列），没有就取 aria-label 或里面的文字 */
function radioText(radio: Element, group: Element): string {
  const groupIds = new Set((group.getAttribute('aria-labelledby') ?? '').split(/\s+/));
  const own = (radio.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter((id) => id && !groupIds.has(id));
  const text = own.map((id) => radio.ownerDocument.getElementById(id)).map((node) => (node ? visibleText(node) : ''));
  return cleanLabel(text.join(' ')) || cleanLabel(radio.getAttribute('aria-label') ?? '') || cleanLabel(visibleText(radio));
}

/**
 * ARIA 单选组（Workable）：原生 radio 藏起来了（aria-hidden，collectFields 不收），能点的是 role=radio 的元素。
 * 原生 radio 看得见、已经按原生单选组收过的跳过
 */
function ariaRadioGroups(root: Element, taken: readonly FieldDescriptor[]): FieldDescriptor[] {
  const fields: FieldDescriptor[] = [];
  for (const group of root.querySelectorAll('[role=radiogroup]')) {
    if (isHiddenField(group) || notAQuestion(group)) continue;
    if (taken.some((field) => field.el === group || group.contains(field.el) || field.el.contains(group))) continue;
    const radios = Array.from(group.querySelectorAll<HTMLElement>('[role=radio]')).filter(
      (radio) => !(radio instanceof HTMLInputElement) && !isHiddenField(radio) && radio.getAttribute('aria-disabled') !== 'true',
    );
    if (radios.length === 0) continue;
    const label = labelFor(group);
    const description = descriptionFor(group);
    fields.push({
      el: group,
      label,
      ...(description && description !== label ? { description } : {}),
      kind: 'radio',
      required: isRequired(group) || radios.some((radio) => isRequired(radio)) || starred(group),
      options: radios.map((radio) => radioText(radio, group)),
      buttons: radios,
    });
  }
  return fields;
}

function byPagePosition(a: FieldDescriptor, b: FieldDescriptor): number {
  if (a.el === b.el) return 0;
  return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

function collect(doc: Document): FieldDescriptor[] {
  const root = doc.body;
  if (!root) return [];
  const fields = mergeCheckboxRuns(collectFields(root, HOOKS)).map(yesNoAsRadio);
  return [...fields, ...ariaRadioGroups(root, fields)].sort(byPagePosition);
}

// ---------- 简历 ----------

const RESUME = /resume|résumé|\bcv\b|curriculum vitae/i;

/**
 * 题目、name、id、data-ui 里写着 resume / CV、又不是 cover letter 的文件框（藏起来的也算：
 * JazzHR、Breezy 的文件框都藏在 “Attach resume” 按钮后面）。认不出就不传，不猜
 */
function resumeInput(doc: Document): HTMLInputElement | null {
  for (const input of doc.querySelectorAll<HTMLInputElement>('input[type=file]')) {
    if (input.disabled || notAQuestion(input) || input.closest('[hidden], [inert], template')) continue;
    const hints = [labelFor(input), input.name, input.id, input.getAttribute('data-ui'), input.getAttribute('aria-label')].join(' ');
    if (RESUME.test(hints) && !/cover/i.test(hints)) return input;
  }
  return null;
}

// ---------- 岗位 ----------

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function isPosting(v: Json): boolean {
  const type = v['@type'];
  return type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'));
}

function findPosting(data: unknown, depth = 0): Json | undefined {
  if (depth > 3) return undefined;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findPosting(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (!isObject(data)) return undefined;
  return isPosting(data) ? data : findPosting(data['@graph'], depth + 1);
}

/** schema.org 的 JobPosting（JazzHR 有）：<script type="application/ld+json">，可能在数组或 @graph 里 */
function jobPosting(doc: Document): Json | undefined {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const found = findPosting(JSON.parse(script.textContent ?? ''));
      if (found) return found;
    } catch {
      // 写坏了的 JSON-LD 不管
    }
  }
  return undefined;
}

/** JSON-LD 里的文字可能带 HTML（描述）和实体（&amp;）。DOMParser 出来的文档不执行脚本、不加载资源 */
function plainText(html: string): string {
  if (!html) return '';
  return squash(visibleText(new DOMParser().parseFromString(html, 'text/html').body));
}

function postingLocation(posting: Json): string {
  const places = Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation];
  const names = places
    .filter(isObject)
    .map((place) => {
      const address = isObject(place.address) ? place.address : {};
      return [str(address.addressLocality), str(address.addressRegion)].map(squash).filter(Boolean).join(', ');
    })
    .filter(Boolean);
  if (names.length > 0) return names.join('; ');
  return str(posting.jobLocationType) === 'TELECOMMUTE' ? 'Remote' : '';
}

// 标题常见写法 “岗位 - 公司 - Application” / “岗位 | 公司 Careers”：按分隔符拆开，去掉 “Careers” “Application” 这类
const TITLE_SEPARATOR = /\s+[|–—-]\s+/;
const NOT_A_NAME = /^(careers?( page| site)?|jobs?( board)?|job application|application|apply( now)?|open positions?)$/i;

const metaContent = (doc: Document, property: string) =>
  squash(doc.querySelector(`meta[property="${property}"]`)?.getAttribute('content'));

function titleParts(text: string): string[] {
  return squash(text)
    .split(TITLE_SEPARATOR)
    .map(squash)
    .filter((part) => part && !NOT_A_NAME.test(part));
}

/**
 * 岗位和公司：先看 JSON-LD 的 JobPosting，再看 og:title / <title>（“岗位 - 公司”）和 og:site_name；
 * 公司实在找不到就用网站域名（Breezy 的 lava.breezy.hr）。只在浮层和投递记录里显示，挑简历用岗位名
 */
function jobMeta(doc: Document): JobMeta {
  const posting = jobPosting(doc);
  const parts = titleParts(metaContent(doc, 'og:title') || doc.title);
  const org = posting?.hiringOrganization;
  const title = plainText(str(posting?.title)) || parts[0] || '';
  const company =
    plainText(isObject(org) ? str(org.name) : str(org)) ||
    metaContent(doc, 'og:site_name') ||
    parts[1] ||
    (doc.location?.hostname ?? '').replace(/^www\./, '');
  const location = posting ? postingLocation(posting) : '';
  const jdText = posting ? plainText(str(posting.description)) : '';
  return { company, title, ...(location ? { location } : {}), ...(jdText ? { jdText } : {}) };
}

export const generic: AtsAdapter = {
  id: 'generic',
  // 不按网址挑：只有我在这一页点了 “Fill this page” 才会用到它
  detect: () => true,
  // 页面上至少有两道题才算申请表（只有一个搜索框、一个订阅框的页面不挂浮层）
  isApplicationForm: (doc) => collect(doc).length >= 2,
  getJobMeta: jobMeta,
  resumeInput,
  collectFields: collect,
  trustFileInput: true,
};
