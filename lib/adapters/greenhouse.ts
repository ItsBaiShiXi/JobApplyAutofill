// Greenhouse 新版 job-boards 表单：job-boards.greenhouse.io 的直链，和公司官网内嵌的 /embed/job_app iframe
// （content script 因为 all_frames 直接跑在 iframe 里，结构和直链一样）。
// 选择器以 fixtures/greenhouse/ 里的真实页面为准，见 PLAN.md「ATS adapter 设计 → Greenhouse」。
// 只管定位和读题，写值一律走 lib/engine/。

import { cleanLabel, labelFor, visibleText } from '@/lib/engine/labelFor';
import type { ProfileKey } from '@/lib/mapping/profileValue';
import { atsFromUrl } from './ats';
import { collectFields, type FormControl } from './collect';
import type { AtsAdapter, FieldDescriptor, JobMeta } from './types';

const FORM = 'form#application-form';

// 按 id 直接认得出来的字段（PLAN 里的 knownFields）。EEO 这几个 id 只在 compliance 版的问卷里有，
// demographic 版问卷（Discord）的 id 是数字，靠题目文字的规则匹配。
// #country 是电话旁边的国家下拉；#candidate-location 是输入后联网搜索的城市下拉
const KNOWN_FIELDS: ReadonlyMap<string, ProfileKey> = new Map<string, ProfileKey>([
  ['first_name', 'personal.firstName'],
  ['last_name', 'personal.lastName'],
  ['preferred_name', 'personal.preferredName'],
  ['email', 'personal.email'],
  ['phone', 'personal.phone'],
  ['country', 'personal.location.country'],
  ['candidate-location', 'personal.location.cityState'],
  ['school--0', 'education.0.school'],
  ['degree--0', 'education.0.degree'],
  ['discipline--0', 'education.0.major'],
  ['start-month--0', 'education.0.startMonth'],
  ['start-year--0', 'education.0.startYear'],
  ['end-month--0', 'education.0.endMonth'],
  ['end-year--0', 'education.0.endYear'],
  ['gender', 'eeo.gender'],
  ['hispanic_ethnicity', 'eeo.hispanicLatino'],
  ['race', 'eeo.race'],
  ['veteran_status', 'eeo.veteran'],
  ['disability_status', 'eeo.disability'],
]);

// 不收集：电话国旗菜单里的搜索框（#iti-0__search-input）、点 “Enter manually” 才出现的粘贴文本框。
// 教育经历只认第一段（--0）：点 “Add another” 加出来的第二段以后，题目文字和第一段一样，
// 规则会把第一段的学校填进去，所以干脆不收集，由我手动填
const SKIP_ID = /^iti-\d+__search-input$|^(resume|cover_letter)_text$|--[1-9]\d*$/;

const formOf = (doc: Document) => doc.querySelector<HTMLFormElement>(FORM);

function fileInput(doc: Document, id: string): HTMLInputElement | null {
  const el = formOf(doc)?.querySelector(`input[type=file]#${id}`);
  return el instanceof HTMLInputElement ? el : null;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 标题一类的短文字：去掉末尾的星号和冒号 */
const textOf = (el: Element | null | undefined) => (el ? cleanLabel(visibleText(el)) : '');

function collect(doc: Document): FieldDescriptor[] {
  const form = formOf(doc);
  if (!form) return [];
  return collectFields(form, {
    skip: (el: FormControl) => SKIP_ID.test(el.id),
    // 文件框自己的 <label> 是按钮上的 “Attach”，题目在外层上传组的 aria-labelledby 上（"Resume/CV"）
    label: (el) => {
      if (!(el instanceof HTMLInputElement) || el.type !== 'file') return undefined;
      const group = el.closest('[role=group]');
      return group ? labelFor(group) : undefined;
    },
    // react-select 的 aria-describedby 只指向占位文字和错误提示，说明文字要按 #<id>-description 找
    description: (el) => {
      const node = el.id ? doc.getElementById(`${el.id}-description`) : null;
      return (node && squash(visibleText(node))) || undefined;
    },
    profileKey: (el: FormControl) => KNOWN_FIELDS.get(el.id),
  });
}

// <title> 是 “Job Application for <岗位> at <公司>”
const TITLE = /^Job Application for (.+) at (.+)$/;

function jobMeta(doc: Document): JobMeta {
  const pageTitle = squash(doc.title);
  const heading = textOf(doc.querySelector('h1.section-header--large'));
  let title = heading;
  let company = '';
  const prefix = heading ? `Job Application for ${heading} at ` : '';
  if (prefix && pageTitle.startsWith(prefix)) {
    company = pageTitle.slice(prefix.length);
  } else {
    // 内嵌版有时只有表单，没有 h1：按最后一个 " at " 拆
    const m = TITLE.exec(pageTitle);
    if (m) {
      title ||= m[1] ?? '';
      company = m[2] ?? '';
    }
  }
  // 后备：左上角 logo 的 alt（"Discord Logo"）
  company ||= (doc.querySelector('.image-container img[alt$=" Logo"]')?.getAttribute('alt') ?? '').replace(/ Logo$/, '');

  const location = textOf(doc.querySelector('.job__location'));
  const jd = doc.querySelector('.job__description');
  const jdText = jd ? squash(visibleText(jd)) : '';
  return {
    company: company.trim(),
    title: title.trim(),
    ...(location ? { location } : {}),
    ...(jdText ? { jdText } : {}),
  };
}

export const greenhouse: AtsAdapter = {
  id: 'greenhouse',
  detect: (url) => atsFromUrl(url) === 'greenhouse',
  isApplicationForm: (doc) => formOf(doc) !== null,
  getJobMeta: jobMeta,
  resumeInput: (doc) => fileInput(doc, 'resume'),
  coverLetterInput: (doc) => fileInput(doc, 'cover_letter'),
  collectFields: collect,
};
