// 字段 → 要填的值。按可靠程度依次试：
//   1. adapter 按稳定选择器认出来的字段（FieldDescriptor.profileKey）
//   2. 输入框的 autocomplete 属性（given-name、email……），和题目文字的规则冲突时放弃
//   3. 题目文字的规则（rules.ts）
//   4. 答案库（profile.answers）
// 统一做类型兼容检查：布尔值只进选择题，文字不进 checkbox，年月只进日期 / 文本 / 下拉；
// 文字进日期框时要是一个完整的日期（"January 1, 2027"），见 dateFor。
// 同意类题和薪资题一律不匹配（CLAUDE.md 硬规则），连答案库也不查；多选题也不匹配，交给 Review。
// 同意类题要不要选“同意”由 fillForm 按 consent.ts 决定，选的时候用 agreeMatch。

import type { DateFormat, FieldDescriptor, FieldKind } from '@/lib/adapters/types';
import { pickOptionIndex, type PickMode } from '@/lib/engine/pickOption';
import type { DateParts } from '@/lib/engine/segmentedDate';
import type { Profile } from '@/utils/profile';
import { agreeOptionIndex } from './consent';
import { pickBoolean } from './pickBoolean';
import { MONTHS, profileValue, type ProfileKey, type ProfileValue } from './profileValue';
import { answerKey, findRule, normLabel } from './rules';
import { sensitiveCategory, type SensitiveCategory } from './sensitive';

/** 要写进去的值：profile 里的值，或者同意类题的“同意”（勾上 / 选表示同意的那一项） */
export type MatchValue = ProfileValue | { type: 'agree' };

export type FieldMatch = {
  /** profile 路径（"personal.email"），答案库的是 "answers:<规范化题目>"，同意类题的是 "consent:agree" */
  key: string;
  value: MatchValue;
  source: 'adapter' | 'autocomplete' | 'rule' | 'answers' | 'consent';
  /** 挑选项的方式：敏感题从答案库复用时只接受精确匹配 */
  mode: PickMode;
  sensitive?: SensitiveCategory;
};

const COMPATIBLE: Record<MatchValue['type'], readonly FieldKind[]> = {
  text: ['text', 'textarea', 'select', 'combobox', 'radio', 'date'],
  bool: ['select', 'combobox', 'radio', 'checkbox'],
  month: ['date', 'text', 'select', 'combobox'],
  agree: ['select', 'combobox', 'radio', 'checkbox'],
};

const fits = (value: MatchValue, kind: FieldKind) => COMPATIBLE[value.type].includes(kind);

// autocomplete 字段名 → profile。只收含义不会错的；"country"（国家代码）、"url"（不知道是哪个链接）不收。
// 用 Map：键来自页面，普通对象会查到 "constructor" 这类原型上的属性
const AUTOCOMPLETE: ReadonlyMap<string, ProfileKey> = new Map<string, ProfileKey>([
  ['given-name', 'personal.firstName'],
  ['family-name', 'personal.lastName'],
  ['name', 'personal.fullName'],
  ['email', 'personal.email'],
  ['tel', 'personal.phone'],
  ['address-level2', 'personal.location.city'],
  ['address-level1', 'personal.location.state'],
  ['country-name', 'personal.location.country'],
  ['postal-code', 'personal.location.zip'],
  ['organization', 'experience.current.company'],
  ['organization-title', 'experience.current.title'],
]);

export type MatchableField = Pick<FieldDescriptor, 'label' | 'kind'> &
  Partial<Pick<FieldDescriptor, 'multiple' | 'autocomplete' | 'profileKey' | 'description'>>;

type Recognized = { key: ProfileKey; source: Exclude<FieldMatch['source'], 'answers'> };

/**
 * 认出是哪道题：adapter 给的 key、autocomplete、题目文字的规则，不看 profile 里有没有值。
 * autocomplete 和题目文字认出的不是一回事（如 "Preferred name" 却标了 given-name）时返回 null：拿不准
 */
function recognize(field: MatchableField, label: string): Recognized | null | undefined {
  if (field.profileKey) return { key: field.profileKey, source: 'adapter' };
  const rule = label ? findRule(label) : undefined;
  const autoKey = field.autocomplete ? AUTOCOMPLETE.get(field.autocomplete) : undefined;
  if (autoKey) return rule && rule.key !== autoKey ? null : { key: autoKey, source: 'autocomplete' };
  if (rule?.key && !rule.unless?.test(label) && (!rule.kinds || rule.kinds.includes(field.kind))) {
    return { key: rule.key, source: 'rule' };
  }
  return undefined;
}

/** 认得出是哪道题时返回对应的 profile key（不看 profile 里有没有值），用来说明没填的原因 */
export function recognizedKey(field: MatchableField): ProfileKey | undefined {
  return recognize(field, normLabel(field.label))?.key;
}

export function matchField(field: MatchableField, profile: Profile): FieldMatch | undefined {
  if (field.kind === 'file' || field.multiple) return undefined;
  const label = normLabel(field.label);
  const sensitive = label ? sensitiveCategory(label) : undefined;
  if (sensitive === 'consent' || sensitive === 'salary') return undefined;
  const tag = sensitive ? { sensitive } : {};

  const fromKey = (key: ProfileKey, source: FieldMatch['source']): FieldMatch | undefined => {
    const value = profileValue(profile, key);
    if (!value || !fits(value, field.kind)) return undefined;
    return { key, value, source, mode: value.type === 'text' && value.exact ? 'strict' : 'loose', ...tag };
  };

  const known = recognize(field, label);
  if (known === null) return undefined;
  if (known) {
    const match = fromKey(known.key, known.source);
    // adapter 和 autocomplete 认出来的说了算：profile 里没有这个值就不填，不再往下找；规则没有值时再查答案库
    if (match || known.source !== 'rule') return match;
  }
  if (!label) return undefined;

  // 答案库：我在 Review 里确认过的答案，按规范化的题目文字（有说明文字时连说明一起）存
  const key = answerKey(field.label, field.description);
  const saved = Object.hasOwn(profile.answers, key) ? profile.answers[key]?.trim() : undefined;
  if (saved) {
    const value: ProfileValue = { type: 'text', text: saved };
    if (fits(value, field.kind)) {
      return { key: `answers:${key}`, value, source: 'answers', mode: sensitive ? 'strict' : 'loose', ...tag };
    }
  }
  return undefined;
}

/**
 * Fill 遇到这道题会不会查答案库（matchField 的第 4 步）：认不出的题、规则认出来但 profile 里没有值的题会查；
 * adapter / autocomplete 认出来的、规则有值的不查（存进答案库也用不上）；同意类、薪资、多选、上传、勾选框不查
 */
export function consultsAnswers(field: MatchableField, profile: Profile): boolean {
  if (field.kind === 'file' || field.multiple || !fits({ type: 'text', text: '' }, field.kind)) return false;
  const label = normLabel(field.label);
  if (!label) return false;
  const sensitive = sensitiveCategory(label);
  if (sensitive === 'consent' || sensitive === 'salary') return false;
  const known = recognize(field, label);
  if (known === null) return false;
  if (!known) return true;
  if (known.source !== 'rule') return false;
  const value = profileValue(profile, known.key);
  return !value || !fits(value, field.kind);
}

/** 年月在下拉里的常见写法，按优先级 */
function monthCandidates(ym: string): string[] {
  const [year = '', mm = ''] = ym.split('-');
  const name = MONTHS[Number(mm) - 1] ?? '';
  return [`${name} ${year}`, `${mm}/${year}`, ym, `${name.slice(0, 3)} ${year}`];
}

/** 同意类题选“同意”时用的匹配；文本框这类没法“同意”的返回 undefined */
export function agreeMatch(field: Pick<FieldDescriptor, 'kind'> & Partial<Pick<FieldDescriptor, 'multiple'>>): FieldMatch | undefined {
  const value: MatchValue = { type: 'agree' };
  if (field.multiple || !fits(value, field.kind)) return undefined;
  return { key: 'consent:agree', value, source: 'consent', mode: 'strict' };
}

/** 选择题（select / combobox / radio）：要选的选项下标；拿不准返回 undefined */
export function chooseOptionIndex(match: FieldMatch, options: readonly string[]): number | undefined {
  const v = match.value;
  switch (v.type) {
    case 'agree':
      return agreeOptionIndex(options);
    case 'bool':
      return pickBoolean(options, v.value);
    case 'text':
      return pickOptionIndex(options, [v.text, ...(v.alternatives ?? [])], match.mode);
    case 'month':
      return pickOptionIndex(options, monthCandidates(v.ym), 'strict');
  }
}

/** 单个 checkbox：要不要勾上；不是布尔值返回 undefined */
export function checkedFor(match: FieldMatch): boolean | undefined {
  if (match.value.type === 'agree') return true;
  return match.value.type === 'bool' ? match.value.value : undefined;
}

/**
 * 文本框 / 日期框里要写的文字。
 * inputType 是 <input> 的 type：年月只写进 type=month（YYYY-MM）和普通文本框（MM/YYYY）；
 * date / week / number 之类要别的格式或要具体到日，profile 里没有，放弃
 */
export function textFor(match: FieldMatch, inputType = 'text'): string | undefined {
  const v = match.value;
  switch (v.type) {
    case 'text':
      return v.text;
    case 'bool':
    case 'agree':
      return undefined;
    case 'month': {
      if (inputType === 'month') return v.ym;
      if (inputType !== 'text' && inputType !== 'search') return undefined;
      const [year, mm] = v.ym.split('-');
      return `${mm}/${year}`;
    }
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "January"、"Jan"、"Sept" → 1–12；不是月份返回 undefined */
function monthNumber(word: string): number | undefined {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return undefined;
  const index = MONTHS.findIndex((m) => m.toLowerCase().startsWith(w));
  return index >= 0 ? index + 1 : undefined;
}

/**
 * 文字里的日期：只认写全了年月日的几种写法（"January 1, 2027"、"1 January 2027"、"01/01/2027"、"2027-01-01"）。
 * "June 2026"、"Immediately"、"2 weeks after offer" 这类不是一个具体的日子，返回 undefined，不猜
 */
export function parseDate(text: string): { year: number; month: number; day: number } | undefined {
  const t = text.trim().replace(/\s+/g, ' ');
  let year: number | undefined;
  let month: number | undefined;
  let day: number | undefined;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^([a-z]+\.?) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/i.exec(t)) && m[1])
    [month, day, year] = [monthNumber(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+\.?),? (\d{4})$/i.exec(t)) && m[2])
    [day, month, year] = [Number(m[1]), monthNumber(m[2]), Number(m[3])];
  if (year === undefined || month === undefined || day === undefined) return undefined;
  // 2 月 30 日之类的不存在的日子：Date 会进位到下个月
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return { year, month, day };
}

/**
 * 日期框里要写的文字：format 是文本框形式的日期选择器要的格式，'YYYY-MM-DD' 给 <input type=date>。
 * 只有文字值、而且是一个完整的日期才写；年月（毕业时间）缺了日，不猜是哪天
 */
export function dateFor(match: FieldMatch, format: DateFormat | 'YYYY-MM-DD'): string | undefined {
  return match.value.type === 'text' ? formatDate(match.value.text, format) : undefined;
}

/**
 * 分段日期框（Workday 的 月 / 年 两格）要的年、月、日：年月值（经历的起止）给年和月；文字给得出几格给几格
 * （完整日期、"09/2025"、"2021"）。写不出年份返回 undefined
 */
export function datePartsFor(match: FieldMatch): DateParts | undefined {
  if (match.value.type === 'month') return textDateParts(match.value.ym);
  return match.value.type === 'text' ? textDateParts(match.value.text) : undefined;
}

/** "2025-09"、"09/2025"、"2021"、完整日期 → 年月日；别的返回 undefined */
export function textDateParts(text: string): DateParts | undefined {
  const t = text.trim();
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})$/.exec(t))) return monthParts(Number(m[1]), Number(m[2]));
  if ((m = /^(\d{1,2})\/(\d{4})$/.exec(t))) return monthParts(Number(m[2]), Number(m[1]));
  if (/^\d{4}$/.test(t)) return { year: Number(t) };
  return parseDate(t);
}

const monthParts = (year: number, month: number): DateParts | undefined =>
  month >= 1 && month <= 12 ? { year, month } : undefined;

/** 文字里的完整日期按 format 写出来；不是一个完整的日期返回 undefined */
export function formatDate(text: string, format: DateFormat | 'YYYY-MM-DD'): string | undefined {
  const date = parseDate(text);
  if (!date) return undefined;
  const { year, month, day } = date;
  return format === 'YYYY-MM-DD' ? `${year}-${pad2(month)}-${pad2(day)}` : `${pad2(month)}/${pad2(day)}/${year}`;
}
