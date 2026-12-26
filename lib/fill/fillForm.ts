// 点 Fill 之后的整个流程（PLAN「ATS adapter 设计 → 填表主流程」）：
//   1. 先上传简历，确认页面显示出文件名
//   2. adapter.collectFields 找题 → fieldMatcher 定值 → 引擎写进去；已经有值的不动
//   3. 页面会读上传的简历再回填的（Lever）：填完别的题后等它读完，核对填过的题，被页面改了就改回；
//      读完简历会改写的题（afterResumeParse，Lever 的地点）最后填
//   4. 再扫一遍，填后来才出现的题（Hispanic 选了 No 才出现的 race 题），最多扫 3 遍
// 经历 / 教育块（Workday）：填之前先按 profile 的条数点 Add 补够块，每块的题按这块对上的那一条填（entries.ts）。
// 同意类题（lib/mapping/consent.ts）：设置里开着“自动同意”时，必答的确认类选“同意”；仲裁协议留给浮层里我点一下（agreeTo）；
// 真正的选择（短信、录音……）和背景调查授权不填。
// 只填，不提交：这里没有任何点击 Submit / Next 的代码，也不能加。

import type { AtsAdapter, FieldDescriptor } from '@/lib/adapters/types';
import { setChecked } from '@/lib/engine/choice';
import { chooseAriaOption, chooseListedOption, isAriaCombobox, isSelectOnly } from '@/lib/engine/combobox';
import { pressKey } from '@/lib/engine/events';
import { FillError } from '@/lib/engine/fillError';
import { chooseFromListbox, isListboxButton, listboxButtonValue } from '@/lib/engine/listbox';
import { isPlaceholderOption, normText } from '@/lib/engine/pickOption';
import {
  chooseNativeOption,
  chooseReactSelect,
  isReactSelectInput,
  nativeSelectOptions,
  reactSelectValues,
  readReactSelectOptions,
} from '@/lib/engine/select';
import { isSegmentedDate, segmentedDateValue, setSegmentedDate } from '@/lib/engine/segmentedDate';
import { isSelectInput, selectInputValues } from '@/lib/engine/selectInput';
import { setText } from '@/lib/engine/setValue';
import { chooseSuggestion } from '@/lib/engine/suggest';
import { pressedIndex, pressToggle } from '@/lib/engine/toggle';
import { setFiles } from '@/lib/engine/uploadFile';
import { waitFor, type WaitOptions } from '@/lib/engine/waitFor';
import { consentKind, type ConsentKind } from '@/lib/mapping/consent';
import {
  agreeMatch,
  checkedFor,
  chooseOptionIndex,
  dateFor,
  datePartsFor,
  matchField,
  recognizedKey,
  textFor,
  type FieldMatch,
} from '@/lib/mapping/fieldMatcher';
import { normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory, type SensitiveCategory } from '@/lib/mapping/sensitive';
import type { Profile } from '@/utils/profile';
import { addEntryBlocks, blockOwners, keyEntryField, type EntryNote } from './entries';

export type FieldResult = {
  field: FieldDescriptor;
  /** filled：这次填的；kept：页面上本来就有值，没动；unfilled：没填，原因见 reason */
  status: 'filled' | 'kept' | 'unfilled';
  /** filled：写进去的值；kept：页面上原有的值 */
  value?: string;
  match?: Pick<FieldMatch, 'key' | 'source'>;
  sensitive?: SensitiveCategory;
  reason?: string;
  /** 填好后页面读简历时又改了这道题，已经写回我们的值 */
  restored?: true;
  /** Claude 答的、我在 Review 里确认后写进去的（status 是 filled） */
  answered?: true;
  /** answered 里没经我看、直接写进去的（lib/llm/trust.ts） */
  auto?: true;
  /** 同意类题是哪一种；选了“同意”的 match.source 是 'consent' */
  consent?: ConsentKind;
  /**
   * 知道填什么，写的时候出了错（列表没打开、页面不认、简历没传上……）：多半是 adapter / 引擎要改，
   * 自动存页面时算进要修的问题（lib/capture/problems.ts）。拿不准、留给我答的题不算
   */
  failed?: true;
};

export type ResumeResult =
  | { status: 'uploaded' | 'kept'; fileName: string }
  | { status: 'none' } // 没选简历
  | { status: 'no-input' } // 页面上没有简历上传框
  | { status: 'unconfirmed' | 'error'; fileName: string; reason: string };

export type FillReport = {
  resume: ResumeResult;
  fields: FieldResult[];
  /** 经历 / 教育块（Workday）：点 Add 加了几块、还差几条没有块；没有这类块就没有 */
  entries?: EntryNote[];
};

export type FillOptions = {
  profile: Profile;
  /** 要上传的简历；调用方从 storage 读出来还原成 File（content script 用 docToFile） */
  resume?: File;
  /** content script 传 ctx.signal：扩展重新加载时中途停下 */
  signal?: AbortSignal;
  /** 设置里的“自动同意”：必答的确认类同意题（AI 政策、隐私声明、“我已阅读”）选“同意”；仲裁协议不算 */
  autoAgree?: boolean;
};

const MAX_PASSES = 3;
const UPLOAD_TIMEOUT = 10_000;
/** 填完别的题之后，最多再等页面读简历这么久（Lever 一般 5 秒左右读完） */
const RESUME_PARSE_TIMEOUT = 10_000;
const STILL_READING = 'the page is still reading the resume: press Fill again';

/** 规则没有答案的几种原因：自动存页面时算进“规则不认得”的题（lib/capture/problems.ts） */
export const NO_ANSWER = 'no answer in profile';
export const NO_OPTION = 'no option matches the profile value';
export const NO_RULE = 'sensitive: no rule for this wording';

export async function fillForm(adapter: AtsAdapter, doc: Document, options: FillOptions): Promise<FillReport> {
  const wait: WaitOptions = options.signal ? { signal: options.signal } : {};
  const resumeInput = adapter.resumeInput(doc);
  const resume = await attachResume(resumeInput, options.resume, wait, adapter.trustFileInput === true, adapter.attachedResume?.(doc));

  // 页面还在读简历时等它读完；超时返回 false。一次 Fill 只等一回，超时以后只看当下
  let waitedForResume = false;
  const resumeParsed = async (): Promise<boolean> => {
    const parsing = () => adapter.resumeParsing?.(doc) ?? false;
    if (!parsing()) return true;
    if (waitedForResume) return false;
    waitedForResume = true;
    try {
      await waitFor(() => !parsing(), { ...wait, root: doc, timeout: RESUME_PARSE_TIMEOUT, what: 'the page to read the resume' });
      return true;
    } catch {
      wait.signal?.throwIfAborted();
      return false;
    }
  };

  const results = new Map<Element, FieldResult>();
  // 每道填好的题刚填完时页面上的值，读完简历后拿来核对
  const written = new Map<Element, string | undefined>();
  const fill = async (field: FieldDescriptor, overwrite = false): Promise<FieldResult> => {
    options.signal?.throwIfAborted();
    const result = await fillField(field, options.profile, wait, { overwrite, autoAgree: options.autoAgree === true });
    if (result.status === 'filled') written.set(field.el, currentValue(field));
    return result;
  };

  /** 页面读简历时改了我们填好的题：再写一遍（按 Lever 现在的代码不会发生，以防它改了） */
  const restoreChanged = async () => {
    for (const [el, before] of [...written]) {
      const result = results.get(el);
      if (!result || result.status !== 'filled' || !el.isConnected || currentValue(result.field) === before) continue;
      const again = await fill(result.field, true);
      results.set(
        el,
        again.status === 'filled'
          ? { ...again, restored: true }
          : {
              ...again,
              reason: `the page changed this after reading the resume; writing it again failed: ${again.reason ?? ''}`,
              failed: true,
            },
      );
    }
  };

  const entries = adapter.entrySections ? await addEntryBlocks(adapter, doc, options.profile, currentValue, wait) : [];

  let checkedResume = false;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const collected = adapter.collectFields(doc);
    const fresh = collected.filter((field) => !results.has(field.el));
    if (fresh.length === 0) break;
    // 经历 / 教育块是谁的：这一遍开始时按页面上的样子定（填进去的公司 / 学校下一遍还对得上）
    const owners = blockOwners(adapter.entrySections?.(doc) ?? [], collected, options.profile, currentValue);
    const fillOne = async (field: FieldDescriptor): Promise<FieldResult> => {
      if (field.el === resumeInput) return resumeFieldResult(field, resume);
      if (!field.entry) return fill(field);
      const keyed = keyEntryField(field, field.entry, owners);
      if ('field' in keyed) return fill(keyed.field);
      const kept = currentValue(field);
      return kept !== undefined ? { field, status: 'kept', value: kept } : { field, status: 'unfilled', reason: keyed.reason };
    };
    // 报告最后按页面顺序排；这里先填别的题，读完简历会改写的题放到最后
    for (const field of fresh.filter((f) => !f.afterResumeParse)) results.set(field.el, await fillOne(field));
    // 页面会读简历回填（adapter 有 resumeParsing）：第一遍填完后等它读完，核对填好的题
    if (adapter.resumeParsing && !checkedResume) {
      checkedResume = true;
      if (await resumeParsed()) await restoreChanged();
    }
    for (const field of fresh.filter((f) => f.afterResumeParse)) {
      const parsed = await resumeParsed();
      results.set(field.el, parsed ? await fill(field) : { field, status: 'unfilled', reason: STILL_READING });
    }
  }

  // 填的过程中被页面拿掉的题（改了前一题的答案）不再报告
  const fields = [...results.values()].filter((r) => r.field.el.isConnected).sort(byPagePosition);
  return { resume, fields, ...(entries.length > 0 ? { entries } : {}) };
}

function byPagePosition(a: FieldResult, b: FieldResult): number {
  if (a.field.el === b.field.el) return 0;
  return a.field.el.compareDocumentPosition(b.field.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

// ---------- 简历 ----------

/**
 * 上传简历，等页面在上传框所在的组里显示出文件名；已经有了就不重复上传。
 * trustFileInput（Generic 兜底）：页面不一定显示文件名（原生文件框自己显示），文件框里有这个文件就算传上了。
 * attached：页面上已经传好的文件（adapter.attachedResume，Workday 会留着上次传的），有就不再传
 */
async function attachResume(
  input: HTMLInputElement | null,
  file: File | undefined,
  wait: WaitOptions,
  trustFileInput: boolean,
  attached?: string,
): Promise<ResumeResult> {
  if (!file) return { status: 'none' };
  if (!input) return { status: 'no-input' };
  if (attached) return { status: 'kept', fileName: attached };
  const area = input.closest('[role=group], fieldset') ?? input.parentElement ?? input;
  const shown = () =>
    (area.textContent ?? '').includes(file.name) || (trustFileInput && input.files?.[0]?.name === file.name);
  if (shown() || (input.files?.length ?? 0) > 0) return { status: 'kept', fileName: input.files?.[0]?.name ?? file.name };
  try {
    setFiles(input, [file]);
  } catch (err) {
    if (!(err instanceof FillError)) throw err;
    return { status: 'error', fileName: file.name, reason: err.message };
  }
  try {
    await waitFor(shown, { ...wait, timeout: UPLOAD_TIMEOUT, what: `"${file.name}" to show up` });
    return { status: 'uploaded', fileName: file.name };
  } catch {
    wait.signal?.throwIfAborted();
    return { status: 'unconfirmed', fileName: file.name, reason: `the page did not show "${file.name}" after upload` };
  }
}

function resumeFieldResult(field: FieldDescriptor, resume: ResumeResult): FieldResult {
  switch (resume.status) {
    case 'uploaded':
      return { field, status: 'filled', value: resume.fileName };
    case 'kept':
      return { field, status: 'kept', value: resume.fileName };
    case 'none':
      return { field, status: 'unfilled', reason: 'no resume chosen' };
    case 'no-input':
      return { field, status: 'unfilled', reason: 'resume input not found' };
    case 'unconfirmed':
    case 'error':
      return { field, status: 'unfilled', reason: resume.reason, failed: true };
  }
}

// ---------- 单个字段 ----------

/** 页面上这道题现在的值；空的返回 undefined */
export function currentValue(field: FieldDescriptor): string | undefined {
  const { el } = field;
  if (field.buttons) {
    const index = pressedIndex(field.buttons);
    return index === undefined ? undefined : (field.options?.[index] ?? field.buttons[index]?.textContent?.trim());
  }
  if (field.inputs) {
    const checked = field.inputs.flatMap((input, i) => (input.checked ? [field.options?.[i] ?? input.value] : []));
    return checked.length > 0 ? checked.join(', ') : undefined;
  }
  if (el instanceof HTMLSelectElement) {
    // value="" 的选项是占位项（HTML 的写法），不管上面写的是 "Select..." 还是
    // "Click Here (If you encounter an issue…)"、"Please indicate your highest level…"（Lever 上见过）
    const selected = Array.from(el.selectedOptions)
      .filter((o) => o.value !== '' && !isPlaceholderOption(normText(o.text)))
      .map((o) => o.text.trim());
    return selected.length > 0 ? selected.join(', ') : undefined;
  }
  if (el instanceof HTMLInputElement && isReactSelectInput(el)) {
    const values = reactSelectValues(el);
    return values.length > 0 ? values.join(', ') : undefined;
  }
  if (isListboxButton(el)) return listboxButtonValue(el);
  if (isSegmentedDate(el)) return segmentedDateValue(el);
  if (isSelectInput(el)) {
    const values = selectInputValues(el);
    return values.length > 0 ? values.join(', ') : undefined;
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    return el.checked ? 'checked' : undefined;
  }
  if (el instanceof HTMLInputElement && el.type === 'file') return el.files?.[0]?.name;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim() || undefined;
  return undefined;
}

/** 同意类题是哪一种（不是同意类题返回 undefined） */
function consentOf(field: FieldDescriptor): ConsentKind | 'unclear' | undefined {
  const label = normLabel(field.label);
  if (sensitiveCategory(label) !== 'consent') return undefined;
  return consentKind(label, normText(field.description ?? '')) ?? 'unclear';
}

/** 同意类题没有选“同意”的原因 */
function whyNotAgreed(field: FieldDescriptor, consent: ConsentKind | 'unclear', autoAgree: boolean): string {
  switch (consent) {
    case 'arbitration':
      return 'arbitration agreement: agree in this panel if you accept it';
    case 'choice':
      return 'your choice: answer yourself';
    case 'acknowledge':
      if (!field.required) return 'optional: answer yourself';
      return autoAgree ? 'needs your confirmation' : 'needs your confirmation (automatic agreement is off in Settings)';
    case 'unclear':
      return 'needs your confirmation';
  }
}

/** 规则没有答案时，告诉我为什么（显示在浮层的未填列表里） */
function whyUnmatched(field: FieldDescriptor): string {
  if (field.kind === 'file') return 'file upload';
  if (field.multiple) return 'multi-select: answer yourself';
  const category = sensitiveCategory(normLabel(field.label)); // 同意类题在 fillField 里先处理了，到不了这里
  if (category === 'salary') return 'salary: fill in yourself';
  // 认得出是哪道题，只是 profile 里这一项空着（例如 gender 没填）
  if (!category || recognizedKey(field)) return NO_ANSWER;
  return NO_RULE;
}

/**
 * overwrite：页面上已有值也照写（只用来写回被页面改掉的、我们刚填过的题）。
 * autoAgree：必答的确认类同意题选“同意”（见 consent.ts）
 */
export async function fillField(
  field: FieldDescriptor,
  profile: Profile,
  wait: WaitOptions = {},
  { overwrite = false, autoAgree = false }: { overwrite?: boolean; autoAgree?: boolean } = {},
): Promise<FieldResult> {
  const consent = consentOf(field);
  const kept = overwrite ? undefined : currentValue(field);
  if (kept !== undefined) return { field, status: 'kept', value: kept, ...(consent && consent !== 'unclear' ? { consent } : {}) };

  if (consent === 'acknowledge' && autoAgree && field.required) return agreeTo(field, wait);
  if (consent) {
    return { field, status: 'unfilled', reason: whyNotAgreed(field, consent, autoAgree), ...(consent !== 'unclear' ? { consent } : {}) };
  }

  const match = matchField(field, profile);
  if (!match) return { field, status: 'unfilled', reason: whyUnmatched(field) };
  const base = { field, match: { key: match.key, source: match.source }, ...(match.sensitive ? { sensitive: match.sensitive } : {}) };
  try {
    const value = await write(field, match, wait);
    return value === undefined
      ? { ...base, status: 'unfilled', reason: NO_OPTION }
      : { ...base, status: 'filled', value };
  } catch (err) {
    if (!(err instanceof FillError)) throw err; // 取消（ctx 失效）等其他错误往上抛
    return { ...base, status: 'unfilled', reason: err.reason, failed: true };
  }
}

/**
 * 同意类题选“同意”：单个勾选框勾上；选择题选表示同意的那一项（只有一项不是否定的，或只有一项以 Yes / I agree 开头），
 * 拿不准就不填。Fill 自动同意确认类题、浮层里我点了同意仲裁协议时用。页面上已经有答案的不动
 */
export async function agreeTo(field: FieldDescriptor, wait: WaitOptions = {}): Promise<FieldResult> {
  const consent = consentOf(field);
  const tag = consent && consent !== 'unclear' ? { consent } : {};
  const kept = currentValue(field);
  if (kept !== undefined) return { field, status: 'kept', value: kept, ...tag };
  const match = agreeMatch(field);
  if (!match) return { field, status: 'unfilled', reason: 'cannot agree to this kind of question: answer yourself', ...tag };
  const base = { field, match: { key: match.key, source: match.source }, ...tag };
  try {
    const value = await write(field, match, wait);
    return value === undefined
      ? { ...base, status: 'unfilled', reason: 'no single option means "I agree": answer yourself' }
      : { ...base, status: 'filled', value };
  } catch (err) {
    if (!(err instanceof FillError)) throw err;
    return { ...base, status: 'unfilled', reason: err.reason, failed: true };
  }
}

/** 按题型写入；返回写进去的值，拿不准返回 undefined */
async function write(field: FieldDescriptor, match: FieldMatch, wait: WaitOptions): Promise<string | undefined> {
  const { el } = field;
  switch (field.kind) {
    case 'text':
    case 'textarea': {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return undefined;
      // 要从联想列表里挑的文本框：拿要填的值去搜，按它和其他写法挑一项
      if (field.suggestions && el instanceof HTMLInputElement && match.value.type === 'text') {
        const { text, alternatives = [] } = match.value;
        return chooseSuggestion(el, field.suggestions, [text, ...alternatives], { ...wait, search: text, mode: match.mode });
      }
      const text = textFor(match, el instanceof HTMLInputElement ? el.type : 'text');
      if (text === undefined) return undefined;
      return setText(el, text); // 页面可能改了格式（电话号码），报告页面上的值
    }
    case 'date': {
      // 分段日期（Workday 的 月 / 年 两格）：一格一格写
      if (isSegmentedDate(el)) {
        const parts = datePartsFor(match);
        return parts ? setSegmentedDate(el, parts, field.label) : undefined;
      }
      return el instanceof HTMLInputElement ? writeDate(field, el, match) : undefined;
    }
    case 'select': {
      // 按钮形式的下拉框（Workday）：点开读全部选项来挑
      if (isListboxButton(el)) return chooseFromListbox(el, (texts) => chooseOptionIndex(match, texts), wait);
      if (!(el instanceof HTMLSelectElement)) return undefined;
      const options = nativeSelectOptions(el);
      const index = chooseOptionIndex(match, options);
      const wanted = index === undefined ? undefined : options[index];
      return wanted === undefined ? undefined : chooseNativeOption(el, [wanted], 'strict');
    }
    case 'combobox':
      if (el instanceof HTMLInputElement && isReactSelectInput(el)) return chooseCombobox(el, match, wait);
      if (isSelectInput(el)) throw new FillError(field.label, 'Workday search box: not supported yet, choose it yourself');
      if (isAriaCombobox(el)) return chooseAriaCombobox(el, match, wait);
      return undefined;
    case 'radio': {
      const index = chooseOptionIndex(match, field.options ?? []);
      if (index === undefined) return undefined;
      // 按钮组（Ashby 的 Yes/No）：按下对应的按钮
      const button = field.buttons?.[index];
      if (button) {
        await pressToggle(button, field.label, wait);
        return field.options?.[index];
      }
      const input = field.inputs?.[index];
      if (!input) return undefined;
      setChecked(input, true);
      return field.options?.[index];
    }
    case 'checkbox': {
      const checked = checkedFor(match);
      if (checked === undefined || !(el instanceof HTMLInputElement)) return undefined;
      setChecked(el, checked);
      return checked ? 'checked' : 'unchecked';
    }
    case 'file':
      return undefined;
  }
}

/**
 * 日期框。文本框形式的日期选择器（Ashby）和 <input type=date> 要一个完整的日期，
 * 按格式写（"January 1, 2027" → 01/01/2027 或 2027-01-01）；type=month 之类的照旧写年月
 */
function writeDate(field: FieldDescriptor, el: HTMLInputElement, match: FieldMatch): string | undefined {
  const format = field.dateFormat ?? (el.type === 'date' ? 'YYYY-MM-DD' : undefined);
  if (!format) {
    const text = textFor(match, el.type);
    return text === undefined ? undefined : setText(el, text);
  }
  const text = dateFor(match, format);
  if (text === undefined) {
    if (match.value.type === 'text') {
      throw new FillError(field.label, `"${match.value.text}" is not a full date (month, day and year)`);
    }
    return undefined;
  }
  const value = setText(el, text);
  // 日期选择器聚焦时弹出日历，按 Esc 收起来，免得挡住下面的题
  if (field.dateFormat) pressKey(el, 'Escape');
  return value;
}

/**
 * 拿要填的值去搜：先搜原文，搜不到再搜第一个其他写法（城市 "San Francisco, CA" 还有
 * "San Francisco, California, United States"）；每次都按全部写法挑
 */
async function searchEachTerm(
  match: FieldMatch,
  choose: (wanted: string[], term: string) => Promise<string>,
): Promise<string | undefined> {
  if (match.value.type !== 'text') return undefined;
  const wanted = [match.value.text, ...(match.value.alternatives ?? [])];
  let lastError: FillError | undefined;
  for (const term of wanted.slice(0, 2)) {
    try {
      return await choose(wanted, term);
    } catch (err) {
      if (!(err instanceof FillError)) throw err;
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return undefined;
}

/**
 * react-select：先打开菜单读全部选项来挑；挑不出来、而且要填的是文字时，
 * 再用要填的值去搜（城市要联网搜才有结果，学校的选项太多）
 */
async function chooseCombobox(input: HTMLInputElement, match: FieldMatch, wait: WaitOptions): Promise<string | undefined> {
  const options = await readReactSelectOptions(input, wait);
  const index = chooseOptionIndex(match, options);
  const picked = index === undefined ? undefined : options[index];
  if (picked !== undefined) return chooseReactSelect(input, [picked], { ...wait, mode: 'strict' });
  return searchEachTerm(match, (wanted, term) => chooseReactSelect(input, wanted, { ...wait, mode: match.mode, search: term }));
}

/**
 * ARIA combobox。Ashby 的地点：选项要搜了才有，直接拿要填的值去搜；
 * 只能选的（Workable 的 “Select an option…”）：点开读全部选项来挑
 */
function chooseAriaCombobox(input: HTMLInputElement, match: FieldMatch, wait: WaitOptions): Promise<string | undefined> {
  if (isSelectOnly(input)) return chooseListedOption(input, (texts) => chooseOptionIndex(match, texts), wait);
  return searchEachTerm(match, (wanted, term) => chooseAriaOption(input, wanted, { ...wait, mode: match.mode, search: term }));
}
