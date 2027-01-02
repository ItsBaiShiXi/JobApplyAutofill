// Workday 申请向导：<租户>.wdN.myworkdayjobs.com/<站点>/job/<地点>/<岗位>_<编号>/apply/applyManually（或 autofillWithResume）。
// 选择器以 fixtures/workday/ 里的真实页面为准（2026-12-20 Adobe 的 6 步），见 PLAN.md「ATS adapter 设计 → Workday」。
// 只管定位和读题，写值一律走 lib/engine/。Next（Save and Continue）永远由我点。
//
// 页面结构：一个 applyFlowPage，里面是当前这一步（applyFlowMyInfoPage、applyFlowMyExpPage……）；各步之间网址不变，
// 换步靠 onStepChange 看进度条。每道题外面一层 [data-automation-id="formField-<题>"]，题目是里面第一个 label 或 legend，
// 必填是题目里的 <abbr>*</abbr>。控件：
// - 文本框、多行文本框、单个勾选框、单选组（有 name）：照常收
// - 下拉框：button[aria-haspopup=listbox]（engine/listbox.ts），旁边一个藏起来的 input 存选中项的 id，不收
// - 搜索选择框（How Did You Hear、Field of Study、Skills、电话国家代码）：selectinput（engine/selectInput.ts）
// - 多选组：fieldset 里一串没有 name 的 checkbox，整组算一道题
// - 分段日期：dateInputWrapper（role=group，月 / 年各一格 spinbutton，engine/segmentedDate.ts），整个算一道 date 题
// 工作经历、教育要点 Add 才出现输入块：每一类是一个 [role=group][aria-labelledby$="-section"]（标题 "Work Experience"），
// 每一块是里面的 [role=group][aria-labelledby$="-panel"]（"Work Experience 1"），Add / Add Another 按钮在块的外面。
// 块里认得出的题带上 entry（哪一类、哪一块、哪一项），题目前面加上块的名字；块对 profile 里哪一条、要不要点 Add
// 由 Fill 定（lib/fill/entries.ts）。证书、语言这些块，和块里认不出的题不收：不能拿规则或 Claude 去猜。

import { cleanLabel, labelFor, visibleText } from '@/lib/engine/labelFor';
import { SELECT_INPUT } from '@/lib/engine/selectInput';
import type { EducationSlot, ExperienceSlot, ProfileKey } from '@/lib/mapping/profileValue';
import { localDate } from '@/lib/applications/date';
import { pageText, saysSubmitted } from '@/lib/fill/submitWatch';
import { atsFromUrl } from './ats';
import { collectFields, isHiddenField, isRequired } from './collect';
import type { AtsAdapter, EntryList, EntrySection, EntrySlot, FieldDescriptor, JobMeta } from './types';

/** 岗位页上的 “You applied for this job on January 1, 2027.” */
const APPLIED = /\byou applied for this job on\b/i;
const APPLIED_DATE = /\byou applied for this job on ([a-z]+ \d{1,2}, \d{4}|\d{1,2} [a-z]+ \d{4})\b/i;

/** 只认写着月份名字的日期：01/02/2027 分不清是哪天，不猜 */
function appliedOn(doc: Document): string | undefined {
  const date = Date.parse(APPLIED_DATE.exec(pageText(doc))?.[1] ?? '');
  return Number.isNaN(date) ? undefined : localDate(date);
}

const PAGE = '[data-automation-id="applyFlowPage"]';
const FIELD = '[data-automation-id^="formField-"]';
const LISTBOX_BUTTON = 'button[aria-haspopup="listbox"]';
const DATE = '[data-automation-id="dateInputWrapper"]';
const ACTIVE_STEP = '[data-automation-id="progressBarActiveStep"]';
const RESUME = 'input[type=file][data-automation-id="file-upload-input-ref"]';
const SECTION = '[role="group"][aria-labelledby$="-section"]';
const BLOCK = '[role="group"][aria-labelledby$="-panel"]';
const ADD = '[data-automation-id="add-button"]';

const SECTION_LISTS: readonly [RegExp, EntryList][] = [
  [/^work experience$/i, 'experience'],
  [/^education$/i, 'education'],
];

// 块里的题（formField-<题>）→ profile 里那一条的哪一项
const EXPERIENCE_FIELDS: ReadonlyMap<string, ExperienceSlot> = new Map<string, ExperienceSlot>([
  ['jobTitle', 'title'],
  ['companyName', 'company'],
  ['location', 'location'],
  ['currentlyWorkHere', 'current'], // 勾上以后 To 那一格就没了
  ['startDate', 'start'],
  ['endDate', 'end'],
  ['roleDescription', 'description'],
]);
const EDUCATION_FIELDS: ReadonlyMap<string, EducationSlot> = new Map<string, EducationSlot>([
  ['schoolName', 'school'],
  ['degree', 'degree'],
  ['fieldOfStudy', 'major'],
  ['gradeAverage', 'gpa'],
  ['firstYearAttended', 'start'], // 只有年
  ['lastYearAttended', 'end'],
]);

// 按 formField-<题> 直接认得出来的字段（PLAN 里的 knownFields）。Workday 自己的系统字段，各家公司一样；
// 公司自己加的问卷题是 formField-<一串 id>，靠题目文字的规则匹配。
// 电话类型、国家、电话国家代码一般已经选好了（Mobile、United States of America、+1），已有值不动
const KNOWN_FIELDS: ReadonlyMap<string, ProfileKey> = new Map<string, ProfileKey>([
  ['legalName--firstName', 'personal.firstName'],
  ['legalName--lastName', 'personal.lastName'],
  ['preferredName--firstName', 'personal.preferredName'],
  ['emailAddress', 'personal.email'],
  ['phoneNumber', 'personal.phoneNational'], // 国家区号是单独一栏（Country Phone Code）
  ['country', 'personal.location.country'],
  ['city', 'personal.location.city'],
  ['countryRegion', 'personal.location.state'],
  ['postalCode', 'personal.location.zip'],
  ['source', 'preferences.howDidYouHear'],
  ['linkedInAccount', 'links.linkedin'],
  ['gender', 'eeo.gender'],
  ['ethnicity', 'eeo.raceEthnicity'],
  ['veteranStatus', 'eeo.veteran'],
]);

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const nameOf = (field: Element) => (field.getAttribute('data-automation-id') ?? '').replace(/^formField-/, '');

/** 题目：这道题里第一个 label 或 legend（问卷题的 legend 里是一段富文本） */
function questionOf(field: Element): Element | null {
  return field.querySelector('label, legend');
}

function questionText(field: Element): string {
  const node = questionOf(field);
  return node ? cleanLabel(visibleText(node)) : '';
}

/** 必填：题目里有 <abbr>*</abbr>，或控件自己标了 aria-required */
function requiredMark(field: Element, control?: Element): boolean {
  const star = questionOf(field)?.querySelector('abbr') ?? null;
  return star !== null || (control !== undefined && isRequired(control));
}

/**
 * 单个勾选框上面的那段话（“Check this box to confirm the statement above.” 确认的是上面的隐私声明）：
 * 往上两层，取这道题前面的兄弟节点里的文字，碰到别的题就停
 */
function statementAbove(field: Element): string | undefined {
  let node: Element | null = field;
  for (let depth = 0; node && depth < 2; depth++, node = node.parentElement) {
    const parts: string[] = [];
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.matches(FIELD) || sib.querySelector(FIELD)) break;
      parts.unshift(visibleText(sib));
    }
    const text = squash(parts.join(' '));
    if (text) return text.slice(0, 4000);
  }
  return undefined;
}

const profileKeyOf = (field: Element) => KNOWN_FIELDS.get(nameOf(field));
const keyed = (field: Element) => {
  const key = profileKeyOf(field);
  return key ? { profileKey: key } : {};
};

/** 下拉框：选项要点开才有，引擎写的时候再读 */
function listboxField(field: Element, button: HTMLButtonElement): FieldDescriptor {
  // 按钮的 aria-label 是 "<题目> <选中项> Required"，问卷题连题目都没有，题目从外层读
  return { el: button, label: questionText(field), kind: 'select', required: requiredMark(field, button), ...keyed(field) };
}

/** 分段日期：题目在 legend 里（"From"），整个 role=group 算一道题 */
function dateField(field: Element, group: HTMLElement): FieldDescriptor {
  const first = group.querySelector('input[role="spinbutton"]') ?? undefined;
  return { el: group, label: questionText(field), kind: 'date', required: requiredMark(field, first), ...keyed(field) };
}

/** 搜索选择框。Skills 可以选好多项，规则不填 */
function selectInputField(field: Element, input: HTMLInputElement): FieldDescriptor {
  return {
    el: input,
    label: questionText(field),
    kind: 'combobox',
    required: requiredMark(field, input),
    ...(nameOf(field) === 'skills' ? { multiple: true } : {}),
    ...keyed(field),
  };
}

/** 多选组：整组算一道题，选项文字在各自的 label[for] 里 */
function checkboxGroupField(field: Element, inputs: HTMLInputElement[]): FieldDescriptor {
  const el = inputs[0]?.closest('fieldset') ?? field;
  return {
    el,
    label: questionText(field),
    kind: 'checkbox',
    required: requiredMark(field) || inputs.some((input) => isRequired(input)),
    multiple: true,
    options: inputs.map((input) => cleanLabel(labelFor(input))),
    inputs,
  };
}

function controlsOf(field: Element): FieldDescriptor[] {
  const date = field.querySelector<HTMLElement>(DATE);
  if (date) return isHiddenField(date) ? [] : [dateField(field, date)];
  const button = field.querySelector<HTMLButtonElement>(LISTBOX_BUTTON);
  if (button) return isHiddenField(button) ? [] : [listboxField(field, button)];
  const select = field.querySelector<HTMLInputElement>(SELECT_INPUT);
  if (select) return isHiddenField(select) ? [] : [selectInputField(field, select)];
  const checkboxes = Array.from(field.querySelectorAll<HTMLInputElement>('input[type=checkbox]')).filter(
    (input) => !input.disabled && !isHiddenField(input),
  );
  if (checkboxes.length > 1) return [checkboxGroupField(field, checkboxes)];
  return collectFields(field, {
    label: () => questionText(field) || undefined,
    required: () => requiredMark(field),
    description: (el) => (el instanceof HTMLInputElement && el.type === 'checkbox' ? statementAbove(field) : undefined),
    profileKey: () => profileKeyOf(field),
  });
}

/** 一个 group 的名字：aria-labelledby 指向的标题（"Work Experience"、"Work Experience 1"） */
function headingOf(group: Element): string {
  const id = group.getAttribute('aria-labelledby') ?? '';
  return squash(group.ownerDocument.getElementById(id)?.textContent ?? '');
}

function sectionList(section: Element): EntryList | undefined {
  const name = headingOf(section);
  return SECTION_LISTS.find(([re]) => re.test(name))?.[1];
}

/** 块里的这道题是 profile 里那一条的哪一项；不是经历 / 教育的块、或者认不出这道题，返回 undefined */
function entryOf(field: Element, block: Element): EntrySlot | undefined {
  const section = block.closest(SECTION);
  const list = section ? sectionList(section) : undefined;
  const name = nameOf(field);
  if (list === 'experience') {
    const slot = EXPERIENCE_FIELDS.get(name);
    return slot ? { list, block, slot } : undefined;
  }
  if (list === 'education') {
    const slot = EDUCATION_FIELDS.get(name);
    return slot ? { list, block, slot } : undefined;
  }
  return undefined;
}

function fieldsOf(field: Element): FieldDescriptor[] {
  const block = field.closest(BLOCK);
  if (!block) return controlsOf(field);
  const entry = entryOf(field, block);
  if (!entry) return [];
  // 块里的题：说明文字（往上找到的是块的标题）不要，profile 的 key 由 Fill 定；题目前面加上块的名字，几块之间分得清
  return controlsOf(field).map(({ description: _description, profileKey: _profileKey, ...rest }) => ({
    ...rest,
    label: `${headingOf(block)}: ${rest.label}`,
    entry,
  }));
}

/** 经历 / 教育这两类块，和各自的 Add 按钮（块外面那个，没有藏起来、没有禁用的） */
function entrySections(doc: Document): EntrySection[] {
  const page = doc.querySelector(PAGE);
  if (!page) return [];
  return Array.from(page.querySelectorAll(SECTION)).flatMap((section) => {
    const list = sectionList(section);
    if (!list) return [];
    const add =
      Array.from(section.querySelectorAll<HTMLElement>(ADD)).find(
        (button) => !button.closest(BLOCK) && !isHiddenField(button) && !(button instanceof HTMLButtonElement && button.disabled),
      ) ?? null;
    return [{ list, name: headingOf(section), blocks: Array.from(section.querySelectorAll(BLOCK)), add }];
  });
}

function collect(doc: Document): FieldDescriptor[] {
  const page = doc.querySelector(PAGE);
  if (!page) return [];
  return Array.from(page.querySelectorAll(FIELD)).flatMap(fieldsOf);
}

/** 进度条上当前这一步的名字（"My Information"）；有两个 label，前一个是 "current step 1 of 6" */
function activeStep(doc: Document): string {
  const labels = doc.querySelectorAll(`${ACTIVE_STEP} label`);
  return squash(labels[labels.length - 1]?.textContent ?? doc.querySelector(ACTIVE_STEP)?.textContent ?? '');
}

/**
 * 这一步叫什么（"My Experience"），投递记录按它分开存每一步：进度条上的名字；
 * 进度条上只有 "current step 1 of 6" 的时候（My Information）用这一步的标题
 */
function stepName(doc: Document): string | undefined {
  const named = activeStep(doc);
  if (named && !/^current step\b/i.test(named)) return named;
  return squash(doc.querySelector(`${PAGE} h3`)?.textContent ?? '') || undefined;
}

/** 这一步的容器（applyFlowMyInfoPage……）+ 进度条上的名字：变了就是换了一步 */
function stepKey(doc: Document): string {
  const page = doc.querySelector(`${PAGE} [data-automation-id^="applyFlow"][data-automation-id$="Page"]`);
  return `${page?.getAttribute('data-automation-id') ?? ''}|${activeStep(doc)}`;
}

function onStepChange(doc: Document, cb: () => void): () => void {
  let last = stepKey(doc);
  const observer = new MutationObserver(() => {
    const now = stepKey(doc);
    if (now === last) return;
    last = now;
    cb();
  });
  observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}

// ---------- 岗位信息 ----------

/** 页面的 canonical / og:url（DOMParser 读进来的 fixture 没有 location） */
function pageHost(doc: Document): string {
  const href =
    doc.querySelector('link[rel=canonical]')?.getAttribute('href') ??
    doc.querySelector('meta[property="og:url"]')?.getAttribute('content') ??
    doc.location?.href ??
    '';
  try {
    return new URL(href).hostname;
  } catch {
    return '';
  }
}

/** JD 页的 schema.org JobPosting 里的公司名 */
function hiringOrganization(doc: Document): string {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data: unknown = JSON.parse(script.textContent ?? '');
      const org = typeof data === 'object' && data !== null ? (data as { hiringOrganization?: { name?: unknown } }).hiringOrganization : undefined;
      if (typeof org?.name === 'string' && org.name.trim()) return squash(org.name);
    } catch {
      // 坏的 JSON 跳过
    }
  }
  return '';
}

/**
 * 公司名，按可靠程度：页头的 "CAREERS AT NVIDIA" → JD 页 JobPosting 里的名字（是法人名："2100 NVIDIA USA"，
 * 去掉前面的编号和后面的国家）→ 网址里的租户（adobe.wd5… → Adobe）。Adobe 前两个都是空的
 */
function companyName(doc: Document): string {
  const header = squash(doc.querySelector('[data-automation-id="headerTitle"]')?.textContent ?? '');
  const fromHeader = header.replace(/^(careers|jobs)\s+(at|with)\s+/i, '').replace(/\s+(careers|jobs)$/i, '');
  if (fromHeader) return fromHeader;
  const org = hiringOrganization(doc)
    .replace(/^\d+\s+/, '')
    .replace(/\s+(USA|US|U\.S\.A?\.?)$/i, '');
  if (org) return org;
  const tenant = pageHost(doc).split('.')[0] ?? '';
  return tenant ? tenant.charAt(0).toUpperCase() + tenant.slice(1) : '';
}

function jobMeta(doc: Document): JobMeta {
  // 申请向导每一步上面都有岗位名（jobTitleHeading）；JD 页上是 jobPostingHeader
  const title =
    squash(doc.querySelector('[data-automation-id="jobTitleHeading"]')?.textContent ?? '') ||
    squash(doc.querySelector('[data-automation-id="jobPostingHeader"]')?.textContent ?? '') ||
    squash(doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? '') ||
    squash(doc.title);
  // 申请页上没有 JD 和地点（在 JD 页上）
  return { company: companyName(doc), title };
}

export const workday: AtsAdapter = {
  id: 'workday',
  detect: (url) => atsFromUrl(url) === 'workday',
  // 有题的那几步才算；JD 页、开始页（Autofill with Resume / Apply Manually）、Review 都没有 formField
  isApplicationForm: (doc) => doc.querySelector(`${PAGE} ${FIELD}`) !== null,
  getJobMeta: jobMeta,
  resumeInput: (doc) => doc.querySelector<HTMLInputElement>(`${PAGE} ${RESUME}`),
  attachedResume: (doc) =>
    squash(doc.querySelector(`${PAGE} [data-automation-id="file-upload-item-name"]`)?.textContent ?? '') || undefined,
  collectFields: collect,
  // 成功提示弹在 Review 上面还是换掉它，各家不一样：不看申请表还在不在，只看我点 Submit 之后新出现的字。
  // 也有直接回到岗位页的（一次真实投递上看到的），那里只写着哪天投过
  submitted: (doc) => saysSubmitted(doc) || APPLIED.test(pageText(doc)),
  appliedOn,
  onStepChange,
  stepName,
  entrySections,
};
