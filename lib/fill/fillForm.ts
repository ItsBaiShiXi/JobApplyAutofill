// 点 Fill 之后的整个流程（PLAN「ATS adapter 设计 → 填表主流程」）：
//   1. 先上传简历，确认页面显示出文件名
//   2. adapter.collectFields 找题 → fieldMatcher 定值 → 引擎写进去；已经有值的不动
//   3. 再扫一遍，填后来才出现的题（Hispanic 选了 No 才出现的 race 题），最多扫 3 遍
// 只填，不提交：这里没有任何点击 Submit / Next 的代码，也不能加。

import type { AtsAdapter, FieldDescriptor } from '@/lib/adapters/types';
import { setChecked } from '@/lib/engine/choice';
import { FillError } from '@/lib/engine/fillError';
import { isPlaceholderOption, normText } from '@/lib/engine/pickOption';
import {
  chooseNativeOption,
  chooseReactSelect,
  isReactSelectInput,
  nativeSelectOptions,
  reactSelectValues,
  readReactSelectOptions,
} from '@/lib/engine/select';
import { setText } from '@/lib/engine/setValue';
import { chooseSuggestion } from '@/lib/engine/suggest';
import { setFiles } from '@/lib/engine/uploadFile';
import { waitFor, type WaitOptions } from '@/lib/engine/waitFor';
import { checkedFor, chooseOptionIndex, matchField, recognizedKey, textFor, type FieldMatch } from '@/lib/mapping/fieldMatcher';
import { normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory, type SensitiveCategory } from '@/lib/mapping/sensitive';
import type { Profile } from '@/utils/profile';

export type FieldResult = {
  field: FieldDescriptor;
  /** filled：这次填的；kept：页面上本来就有值，没动；unfilled：没填，原因见 reason */
  status: 'filled' | 'kept' | 'unfilled';
  /** filled：写进去的值；kept：页面上原有的值 */
  value?: string;
  match?: Pick<FieldMatch, 'key' | 'source'>;
  sensitive?: SensitiveCategory;
  reason?: string;
};

export type ResumeResult =
  | { status: 'uploaded' | 'kept'; fileName: string }
  | { status: 'none' } // 没选简历
  | { status: 'no-input' } // 页面上没有简历上传框
  | { status: 'unconfirmed' | 'error'; fileName: string; reason: string };

export type FillReport = { resume: ResumeResult; fields: FieldResult[] };

export type FillOptions = {
  profile: Profile;
  /** 要上传的简历；调用方从 storage 读出来还原成 File（content script 用 docToFile） */
  resume?: File;
  /** content script 传 ctx.signal：扩展重新加载时中途停下 */
  signal?: AbortSignal;
};

const MAX_PASSES = 3;
const UPLOAD_TIMEOUT = 10_000;

export async function fillForm(adapter: AtsAdapter, doc: Document, options: FillOptions): Promise<FillReport> {
  const wait: WaitOptions = options.signal ? { signal: options.signal } : {};
  const resumeInput = adapter.resumeInput(doc);
  const resume = await attachResume(resumeInput, options.resume, wait);

  const results = new Map<Element, FieldResult>();
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const fresh = adapter.collectFields(doc).filter((field) => !results.has(field.el));
    if (fresh.length === 0) break;
    for (const field of fresh) {
      options.signal?.throwIfAborted();
      const result =
        field.el === resumeInput ? resumeFieldResult(field, resume) : await fillField(field, options.profile, wait);
      results.set(field.el, result);
    }
  }

  // 填的过程中被页面拿掉的题（改了前一题的答案）不再报告
  const fields = [...results.values()].filter((r) => r.field.el.isConnected).sort(byPagePosition);
  return { resume, fields };
}

function byPagePosition(a: FieldResult, b: FieldResult): number {
  if (a.field.el === b.field.el) return 0;
  return a.field.el.compareDocumentPosition(b.field.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

// ---------- 简历 ----------

async function attachResume(input: HTMLInputElement | null, file: File | undefined, wait: WaitOptions): Promise<ResumeResult> {
  if (!file) return { status: 'none' };
  if (!input) return { status: 'no-input' };
  // 上传后页面在上传框所在的组里显示文件名；已经有了就不重复上传
  const area = input.closest('[role=group], fieldset') ?? input.parentElement ?? input;
  const shown = () => (area.textContent ?? '').includes(file.name);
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
      return { field, status: 'unfilled', reason: resume.reason };
  }
}

// ---------- 单个字段 ----------

/** 页面上这道题现在的值；空的返回 undefined */
export function currentValue(field: FieldDescriptor): string | undefined {
  const { el } = field;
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
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    return el.checked ? 'checked' : undefined;
  }
  if (el instanceof HTMLInputElement && el.type === 'file') return el.files?.[0]?.name;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim() || undefined;
  return undefined;
}

/** 规则没有答案时，告诉我为什么（显示在浮层的未填列表里） */
function whyUnmatched(field: FieldDescriptor): string {
  if (field.kind === 'file') return 'file upload';
  if (field.multiple) return 'multi-select: answer yourself';
  const category = sensitiveCategory(normLabel(field.label));
  if (category === 'consent') return 'needs your confirmation';
  if (category === 'salary') return 'salary: fill in yourself';
  // 认得出是哪道题，只是 profile 里这一项空着（例如 gender 没填）
  if (!category || recognizedKey(field)) return 'no answer in profile';
  return 'sensitive: no rule for this wording';
}

export async function fillField(field: FieldDescriptor, profile: Profile, wait: WaitOptions = {}): Promise<FieldResult> {
  const kept = currentValue(field);
  if (kept !== undefined) return { field, status: 'kept', value: kept };

  const match = matchField(field, profile);
  if (!match) return { field, status: 'unfilled', reason: whyUnmatched(field) };
  const base = { field, match: { key: match.key, source: match.source }, ...(match.sensitive ? { sensitive: match.sensitive } : {}) };
  try {
    const value = await write(field, match, wait);
    return value === undefined
      ? { ...base, status: 'unfilled', reason: 'no option matches the profile value' }
      : { ...base, status: 'filled', value };
  } catch (err) {
    if (!(err instanceof FillError)) throw err; // 取消（ctx 失效）等其他错误往上抛
    return { ...base, status: 'unfilled', reason: err.message.replace(/^\[autofill\] [^:]*: /, '') };
  }
}

/** 按题型写入；返回写进去的值，拿不准返回 undefined */
async function write(field: FieldDescriptor, match: FieldMatch, wait: WaitOptions): Promise<string | undefined> {
  const { el } = field;
  switch (field.kind) {
    case 'text':
    case 'textarea':
    case 'date': {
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
    case 'select': {
      if (!(el instanceof HTMLSelectElement)) return undefined;
      const options = nativeSelectOptions(el);
      const index = chooseOptionIndex(match, options);
      const wanted = index === undefined ? undefined : options[index];
      return wanted === undefined ? undefined : chooseNativeOption(el, [wanted], 'strict');
    }
    case 'combobox':
      return el instanceof HTMLInputElement && isReactSelectInput(el) ? chooseCombobox(el, match, wait) : undefined;
    case 'radio': {
      const index = chooseOptionIndex(match, field.options ?? []);
      if (index === undefined) return undefined;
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
 * react-select：先打开菜单读全部选项来挑；挑不出来、而且要填的是文字时，
 * 再用要填的值去搜（城市要联网搜才有结果，学校的选项太多）
 */
async function chooseCombobox(input: HTMLInputElement, match: FieldMatch, wait: WaitOptions): Promise<string | undefined> {
  const options = await readReactSelectOptions(input, wait);
  const index = chooseOptionIndex(match, options);
  const picked = index === undefined ? undefined : options[index];
  if (picked !== undefined) return chooseReactSelect(input, [picked], { ...wait, mode: 'strict' });

  if (match.value.type !== 'text') return undefined;
  const wanted = [match.value.text, ...(match.value.alternatives ?? [])];
  let lastError: FillError | undefined;
  for (const term of wanted.slice(0, 2)) {
    try {
      return await chooseReactSelect(input, wanted, { ...wait, mode: match.mode, search: term });
    } catch (err) {
      if (!(err instanceof FillError)) throw err;
      lastError = err;
    }
  }
  throw lastError ?? new FillError(input.id, 'no option matches');
}
