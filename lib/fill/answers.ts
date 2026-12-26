// Fill 之后剩下的题交给 Claude（Phase 3 Review）的 content script 这一侧：
// - questionsToAsk：从 FillReport 里挑出要问的题，读出下拉框的选项，编好题号
// - writeAnswer：我在 Review 里确认过的答案经 lib/engine/ 写进页面
// - whyNotSaved：写进去的答案哪些存进答案库（lib/background/answerLibrary.ts）
// 问哪些题（PLAN「填表主流程」第 7 步）：没填上的必填自由文本题（含日期），和没填上的选择题。
// 同意 / 确认类、薪资、多选题、读不出选项的选择题不发出去（sortQuestions，background 收到后还会再筛一遍）。
// 经历 / 教育块里的题（Workday）也不发：只照 profile 填，没对上 profile 的块是别的工作，不让 Claude 编。
// 只填，不提交：这里没有任何点击 Submit / Next 的代码，也不能加。

import type { FieldDescriptor } from '@/lib/adapters/types';
import { setChecked } from '@/lib/engine/choice';
import { chooseAriaOption, chooseListedOption, isAriaCombobox, isSelectOnly } from '@/lib/engine/combobox';
import { pressKey } from '@/lib/engine/events';
import { FillError } from '@/lib/engine/fillError';
import { chooseFromListbox, isListboxButton, readListboxOptions } from '@/lib/engine/listbox';
import { isPlaceholderOption, normText, pickOptionIndex } from '@/lib/engine/pickOption';
import { isSegmentedDate, setSegmentedDate } from '@/lib/engine/segmentedDate';
import { chooseNativeOption, chooseReactSelect, isReactSelectInput, nativeSelectOptions, readReactSelectOptions } from '@/lib/engine/select';
import { setText } from '@/lib/engine/setValue';
import { pressToggle } from '@/lib/engine/toggle';
import type { WaitOptions } from '@/lib/engine/waitFor';
import { sortQuestions } from '@/lib/llm/prompt';
import { formatDate, textDateParts } from '@/lib/mapping/fieldMatcher';
import { answerKey, normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory } from '@/lib/mapping/sensitive';
import type { AnswerCandidate, LlmQuestion } from '@/utils/messages';
import type { FieldResult } from './fillForm';

/** 发出去的一道题和它在页面上的字段 */
export type PendingQuestion = { field: FieldDescriptor; question: LlmQuestion };

const MAX_QUESTIONS = 60;
const MAX_OPTIONS = 300;
const CHOICE_KINDS: ReadonlySet<FieldDescriptor['kind']> = new Set(['select', 'combobox', 'radio', 'checkbox']);
/** 单个勾选框（不是一组）当成 Yes / No 来问 */
const CHECKBOX_OPTIONS = ['Yes', 'No'];

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/**
 * 这道没填上的题要不要问 Claude。单个勾选框只问必填的：选填的多半是“订阅职位推送”这类，不替我勾。
 * 同意类、薪资不问（先筛掉，免得为了它们去点开页面上的菜单）
 */
function worthAsking(result: FieldResult): boolean {
  const { field } = result;
  if (result.status !== 'unfilled' || field.kind === 'file' || field.multiple || field.entry) return false;
  const category = sensitiveCategory(normLabel(field.label));
  if (category === 'consent' || category === 'salary') return false;
  return field.required || (CHOICE_KINDS.has(field.kind) && field.kind !== 'checkbox');
}

/**
 * 选择题的选项文字（去掉 "Select..." 这类占位项）。react-select 和只能选的 combobox 要点开菜单读；
 * 要打字搜才有选项的（地点）返回 undefined。读不出来也返回 undefined：这道题就不问了
 */
async function readChoices(field: FieldDescriptor, wait: WaitOptions): Promise<string[] | undefined> {
  const { el } = field;
  let options: string[] | undefined;
  try {
    if (field.options) options = field.options;
    else if (el instanceof HTMLSelectElement) options = nativeSelectOptions(el);
    else if (field.kind === 'checkbox') options = CHECKBOX_OPTIONS;
    else if (el instanceof HTMLInputElement && isReactSelectInput(el)) options = await readReactSelectOptions(el, wait);
    else if (isListboxButton(el)) options = await readListboxOptions(el, wait);
    else if (isAriaCombobox(el) && isSelectOnly(el)) {
      await chooseListedOption(
        el,
        (texts) => {
          options = texts;
          return undefined; // 只读，不选
        },
        wait,
      );
    }
  } catch (err) {
    if (!(err instanceof FillError)) throw err; // 取消等往上抛
    console.info('[autofill] could not read the options', field.label, err.message);
    return undefined;
  }
  const real = options?.filter((o) => !isPlaceholderOption(normText(o))).map((o) => clip(o, 500));
  return real && real.length > 0 && real.length <= MAX_OPTIONS ? real : undefined;
}

export async function questionsToAsk(results: readonly FieldResult[], wait: WaitOptions = {}): Promise<PendingQuestion[]> {
  const pending: PendingQuestion[] = [];
  for (const result of results.filter(worthAsking)) {
    const { field } = result;
    if (!field.el.isConnected) continue;
    const question: LlmQuestion = {
      id: `q${pending.length}`,
      label: clip(field.label, 2000),
      ...(field.description ? { description: clip(field.description, 4000) } : {}),
      kind: field.kind === 'file' ? 'text' : field.kind,
      required: field.required,
    };
    if (CHOICE_KINDS.has(field.kind)) {
      const options = await readChoices(field, wait);
      if (!options) continue;
      question.options = options;
    }
    pending.push({ field, question });
  }
  const { general, sensitive } = sortQuestions(pending.map((p) => p.question));
  const keep = new Set([...general, ...sensitive].map((q) => q.id));
  return pending.filter((p) => keep.has(p.question.id)).slice(0, MAX_QUESTIONS);
}

// ---------- 答案库 ----------

/**
 * 这条答案为什么不存进答案库（下次同样的题直接用）；该存返回 undefined。
 * 和这家公司、这个岗位有关的不存（Claude 归为 why_company / why_role 的，或题目里提到公司名、岗位名的）：
 * 换一家公司就不对了。单个勾选框不存：答案库只存文字，勾选框复用不了
 */
export function whyNotSaved(
  field: FieldDescriptor,
  type: AnswerCandidate['type'],
  job: { company: string; title: string },
): string | undefined {
  const label = normLabel(field.label);
  const category = label ? sensitiveCategory(label) : undefined;
  if (!label || category === 'consent' || category === 'salary') return 'not a question to reuse';
  if (field.kind === 'checkbox') return 'checkboxes are not saved';
  const padded = ` ${answerKey(field.label, field.description)} `; // 说明文字里提到也算
  const mentions = [job.company, job.title].some((name) => {
    const n = normText(name);
    return n.length > 1 && padded.includes(` ${n} `);
  });
  if (type === 'why_company' || type === 'why_role' || mentions) return 'it is about this company or role';
  return undefined;
}

// ---------- 写进页面 ----------

/** 选项里和 answer 一样的那一项（一字不差，或规范化后唯一相等） */
function optionIndex(options: readonly string[], answer: string): number | undefined {
  const exact = options.indexOf(answer);
  return exact >= 0 ? exact : pickOptionIndex(options, [answer], 'strict');
}

/**
 * 把我确认过的答案写进这道题，返回页面上写进去的值。选择题的答案必须是某个选项（strict，不猜）；
 * 写不进去抛 FillError
 */
export async function writeAnswer(field: FieldDescriptor, answer: string, wait: WaitOptions = {}): Promise<string> {
  const { el, label } = field;
  const fail = (why: string): never => {
    throw new FillError(label, why);
  };
  const value = answer.trim();
  if (!value) fail('the answer is empty');

  switch (field.kind) {
    case 'text':
    case 'textarea':
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return fail('not a text box');
      return setText(el, value);
    case 'date': {
      if (isSegmentedDate(el)) return setSegmentedDate(el, textDateParts(value) ?? fail(`"${value}" is not a date`), field.label);
      if (!(el instanceof HTMLInputElement)) return fail('not a text box');
      const format = field.dateFormat ?? (el.type === 'date' ? 'YYYY-MM-DD' : undefined);
      if (!format) return setText(el, value);
      const text = formatDate(value, format) ?? fail(`"${value}" is not a full date (month, day and year)`);
      const written = setText(el, text);
      if (field.dateFormat) pressKey(el, 'Escape'); // 收起日期选择器的日历
      return written;
    }
    case 'select':
      if (isListboxButton(el)) {
        const picked = await chooseFromListbox(el, (texts) => optionIndex(texts, value), wait);
        return picked ?? fail(`no option is "${value}"`);
      }
      if (!(el instanceof HTMLSelectElement)) return fail('not a dropdown');
      return chooseNativeOption(el, [value], 'strict');
    case 'radio': {
      const index = optionIndex(field.options ?? [], value) ?? fail(`no option is "${value}"`);
      const button = field.buttons?.[index];
      if (button) {
        await pressToggle(button, label, wait);
        return field.options?.[index] ?? value;
      }
      const input = field.inputs?.[index] ?? fail(`no option is "${value}"`);
      setChecked(input, true);
      return field.options?.[index] ?? value;
    }
    case 'combobox': {
      if (el instanceof HTMLInputElement && isReactSelectInput(el)) return chooseReactSelect(el, [value], { ...wait, mode: 'strict' });
      if (!isAriaCombobox(el)) return fail('unsupported dropdown');
      if (isSelectOnly(el)) {
        const picked = await chooseListedOption(el, (texts) => optionIndex(texts, value), wait);
        return picked ?? fail(`no option is "${value}"`);
      }
      return chooseAriaOption(el, [value], { ...wait, mode: 'strict', search: value });
    }
    case 'checkbox': {
      if (field.inputs || !(el instanceof HTMLInputElement)) return fail('a group of checkboxes: answer it yourself');
      const index = optionIndex(CHECKBOX_OPTIONS, value) ?? fail('answer Yes or No');
      setChecked(el, index === 0);
      return index === 0 ? 'checked' : 'unchecked';
    }
    case 'file':
      return fail('file upload');
  }
}
