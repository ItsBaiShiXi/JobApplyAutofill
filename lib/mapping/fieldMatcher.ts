// 字段 → 要填的值。先跑规则（rules.ts），规则不认识再查答案库（profile.answers）。
// 统一做类型兼容检查：布尔值只进选择题，文字不进 checkbox，年月只进日期 / 文本 / 下拉。
// 同意类题和薪资题一律不匹配（CLAUDE.md 硬规则），连答案库也不查。

import type { FieldDescriptor, FieldKind } from '@/lib/adapters/types';
import { pickOptionIndex, type PickMode } from '@/lib/engine/pickOption';
import type { Profile } from '@/utils/profile';
import { pickBoolean } from './pickBoolean';
import { profileValue, type ProfileValue } from './profileValue';
import { findRule, normLabel } from './rules';
import { sensitiveCategory, type SensitiveCategory } from './sensitive';

export type FieldMatch = {
  /** profile 路径（"personal.email"），答案库的是 "answers:<规范化题目>" */
  key: string;
  value: ProfileValue;
  source: 'rule' | 'answers';
  /** 挑选项的方式：敏感题从答案库复用时只接受精确匹配 */
  mode: PickMode;
  sensitive?: SensitiveCategory;
};

const COMPATIBLE: Record<ProfileValue['type'], readonly FieldKind[]> = {
  text: ['text', 'textarea', 'select', 'combobox', 'radio'],
  bool: ['select', 'combobox', 'radio', 'checkbox'],
  month: ['date', 'text', 'select', 'combobox'],
};

const fits = (value: ProfileValue, kind: FieldKind) => COMPATIBLE[value.type].includes(kind);

export function matchField(field: Pick<FieldDescriptor, 'label' | 'kind'>, profile: Profile): FieldMatch | undefined {
  const label = normLabel(field.label);
  if (!label || field.kind === 'file') return undefined;
  const sensitive = sensitiveCategory(label);
  if (sensitive === 'consent' || sensitive === 'salary') return undefined;
  const tag = sensitive ? { sensitive } : {};

  const rule = findRule(label);
  if (rule?.key && !rule.unless?.test(label) && (!rule.kinds || rule.kinds.includes(field.kind))) {
    const value = profileValue(profile, rule.key);
    if (value && fits(value, field.kind)) return { key: rule.key, value, source: 'rule', mode: 'loose', ...tag };
  }

  // 答案库：我在 Review 里确认过的答案，按规范化的题目文字存
  const saved = profile.answers[label]?.trim();
  if (saved) {
    const value: ProfileValue = { type: 'text', text: saved };
    if (fits(value, field.kind)) {
      return { key: `answers:${label}`, value, source: 'answers', mode: sensitive ? 'strict' : 'loose', ...tag };
    }
  }
  return undefined;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** 年月在下拉里的常见写法，按优先级 */
function monthCandidates(ym: string): string[] {
  const [year = '', mm = ''] = ym.split('-');
  const name = MONTHS[Number(mm) - 1] ?? '';
  return [`${name} ${year}`, `${mm}/${year}`, ym, `${name.slice(0, 3)} ${year}`];
}

/** 选择题（select / combobox / radio）：要选的选项下标；拿不准返回 undefined */
export function chooseOptionIndex(match: FieldMatch, options: readonly string[]): number | undefined {
  const v = match.value;
  switch (v.type) {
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
  return match.value.type === 'bool' ? match.value.value : undefined;
}

/**
 * 文本框 / 日期框里要写的文字。
 * inputType 是 <input> 的 type：type=month 写 YYYY-MM；type=date 要具体到日，profile 里没有，放弃
 */
export function textFor(match: FieldMatch, inputType = 'text'): string | undefined {
  const v = match.value;
  switch (v.type) {
    case 'text':
      return v.text;
    case 'bool':
      return undefined;
    case 'month': {
      if (inputType === 'month') return v.ym;
      if (inputType === 'date') return undefined;
      const [year, mm] = v.ym.split('-');
      return `${mm}/${year}`;
    }
  }
}
