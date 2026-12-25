// 题目文字 → profile 字段。规则只求准、不求全：拿不准就不认，交给答案库 → LLM → Review。
// - 输入是 normLabel 规范化过的文字：小写、无标点（"U.S." → "u s"）、去掉 "(optional)" 和题号
// - 按顺序逐条匹配，第一条命中的就是结论；题型不在 kinds 里也不会再往下找
// - key 为 null：认出来了，但故意不答（例如把授权和 sponsorship 问在一起的题）
// - unless：命中了也放弃的情况（例如问的是别的国家）

import type { FieldKind } from '@/lib/adapters/types';
import { normText } from '@/lib/engine/pickOption';
import type { ProfileKey } from './profileValue';

/** 单行文本框：姓名、邮箱、电话、链接这类只该出现在单行框里的值 */
export const LINE: readonly FieldKind[] = ['text'];
export const TEXT: readonly FieldKind[] = ['text', 'textarea'];
export const CHOICE: readonly FieldKind[] = ['select', 'combobox', 'radio', 'checkbox'];

export type Rule = {
  re: RegExp;
  key: ProfileKey | null;
  kinds?: readonly FieldKind[];
  unless?: RegExp;
};

/** 题目问的是美国以外的地方：工作授权类规则不答（我只投美国岗位，这种题要人看） */
const NON_US =
  /\b(canada|canadian|uk|united kingdom|britain|england|europe|european|eu|germany|france|ireland|netherlands|india|china|japan|singapore|australia|israel|mexico|brazil|switzerland|poland|spain|italy|korea|taiwan|hong kong)\b/;

// "require Notion to sponsor an immigration case"（Ashby 上的 Notion）也算
const SPONSOR = String.raw`(sponsorship|sponsor (you|your|me|my|an? (immigration|visa)))\b`;
const AUTHORIZED = String.raw`\bauthori[sz]ed\b`;

export const RULES: readonly Rule[] = [
  // ---- 工作授权和 sponsorship 问在同一句：放最前面，免得被下面的单项规则抢走 ----
  {
    re: new RegExp(`${AUTHORIZED}.*\\bwithout\\b.*${SPONSOR}|\\bwithout\\b.*${SPONSOR}.*${AUTHORIZED}`),
    key: 'workAuth.authorizedWithoutSponsorship',
    kinds: CHOICE,
    unless: NON_US,
  },
  { re: new RegExp(`${AUTHORIZED}.*${SPONSOR}|${SPONSOR}.*${AUTHORIZED}`), key: null },

  // ---- how did you hear：放在 linkedin 前面，它的题目里常带 "e.g. LinkedIn" ----
  {
    re: /\bhow did you hear\b|\bhow you heard about\b|\bhow did you find out about\b|\bhow did you learn about (us|this|the (job|role|position|opening|opportunity))\b|\bwhere did you (hear|see|find) (about )?(us|this|the)\b|^(referral )?source$/,
    key: 'preferences.howDidYouHear',
  },

  // ---- 姓名、联系方式 ----
  { re: /^(legal )?first name\b|^given name\b/, key: 'personal.firstName', kinds: LINE },
  { re: /^(legal )?(last|family) name\b|^surname\b/, key: 'personal.lastName', kinds: LINE },
  { re: /^(your )?(full )?(legal )?name$/, key: 'personal.fullName', kinds: LINE },
  { re: /^(what is your )?preferred (first )?name\b/, key: 'personal.preferredName', kinds: LINE },
  { re: /^(confirm )?(your )?e ?mail( address)?$/, key: 'personal.email', kinds: LINE },
  { re: /^(your )?((mobile|cell|primary|home) )?(phone|mobile|cell ?phone)( number)?$/, key: 'personal.phone', kinds: LINE },
  { re: /\blinked ?in\b/, key: 'links.linkedin', kinds: LINE },
  { re: /\bgit ?hub\b/, key: 'links.github', kinds: LINE },
  { re: /\b(portfolio|personal (web ?)?site)\b|^(your )?website( url| link)?$/, key: 'links.portfolio', kinds: LINE },

  // ---- 工作、教育 ----
  { re: /^(current )?(company|employer)( name)?$|^org$/, key: 'experience.current.company', kinds: LINE },
  { re: /^current (job )?(title|position|role)$/, key: 'experience.current.title', kinds: LINE },
  // "Which university are you currently attending or did you last attend?" 后面常跟一句选项说明，所以那一种不加结尾锚点；
  // 只问 "currently attending" 的不收（已经毕业的人不该填）
  {
    re: /^(name of )?(school|university|college|institution)( name)?$|^(what|which) (school|university|college) did you (attend|graduate from)$|^(what|which) (school|university|college) are you (currently )?attending or did you (last )?attend\b/,
    key: 'education.0.school',
  },
  { re: /^(highest )?degree( type| level| obtained)?$/, key: 'education.0.degree' },
  {
    re: /^(major|field of study|area of study|discipline|concentration)$|^what (was|is) your (major( field of study)?|field of study|area of study)$/,
    key: 'education.0.major',
  },
  { re: /^(cumulative |overall )?gpa$/, key: 'education.0.gpa', kinds: LINE },
  { re: /^((expected|anticipated) )?(graduation year|year of graduation)$/, key: 'education.0.endYear' },
  {
    re: /^((expected|anticipated) )?(graduation date|date of graduation)$|^when (do|did|will) you graduate$/,
    key: 'education.0.end',
  },

  // ---- 所在地（加锚点：不能命中 "relocation"、"location preference"）----
  { re: /^(current )?location( city)?$|^where are you (currently )?(located|based)$/, key: 'personal.location.cityState' },
  { re: /^(current )?city( of residence)?$/, key: 'personal.location.city' },
  { re: /^(current )?state( of residence)?$|^state province$/, key: 'personal.location.state' },
  { re: /^(current )?country( of residence)?$/, key: 'personal.location.country' },
  // "Are you currently located in the US?"：按 profile 里的国家答是 / 否
  {
    re: /^(are you (currently )?(located|based|living|residing)|do you (currently )?(live|reside)) in the (us|u s|usa|united states( of america)?)$/,
    key: 'personal.location.inUS',
    kinds: CHOICE,
  },
  { re: /^(zip|postal)( code)?$|^zipcode$/, key: 'personal.location.zip', kinds: LINE },

  // ---- 公民身份、工作授权、sponsorship（只写进选择题）----
  // “公民或绿卡”问的是 U.S. person 一类的身份，不能当成“是不是公民”答
  {
    re: /\bcitizen\b.*\b(permanent resident|green card)\b|\b(permanent resident|green card)\b.*\bcitizen\b/,
    key: 'workAuth.usPerson',
    kinds: CHOICE,
  },
  { re: /\bitar\b|\bexport control(s|led)?\b|\bu ?s persons?\b/, key: 'workAuth.usPerson', kinds: CHOICE },
  {
    re: /\bu ?s citizen\b|\bcitizen of the united states\b|^(u ?s )?citizenship( status)?$/,
    key: 'workAuth.usCitizen',
    kinds: CHOICE,
  },
  {
    // "can you provide documentation establishing your identity and right to work in the country where this position will be based?"（Workday 上的 Adobe，I-9）
    re: /\b(legally )?authori[sz]ed to work\b|\beligible to work\b|^(u ?s )?work authori[sz]ation$|\bright to work\b/,
    key: 'workAuth.authorizedUS',
    kinds: CHOICE,
    unless: NON_US,
  },
  // "now or in the future" 也归 future
  {
    re: new RegExp(`\\bfuture\\b.*${SPONSOR}|${SPONSOR}.*\\bfuture\\b`),
    key: 'workAuth.needsSponsorshipFuture',
    kinds: CHOICE,
    unless: NON_US,
  },
  {
    re: new RegExp(`\\b(now|currently)\\b.*${SPONSOR}`),
    key: 'workAuth.needsSponsorshipNow',
    kinds: CHOICE,
    unless: NON_US,
  },
  { re: new RegExp(`${SPONSOR}`), key: 'workAuth.needsSponsorshipFuture', kinds: CHOICE, unless: NON_US },

  // ---- 偏好 ----
  // 不能用 /relocat/：会命中 "relocation assistance"
  { re: /\bwilling to relocate\b|\bopen to relocat\w*|\bable to relocate\b/, key: 'preferences.relocate', kinds: CHOICE },
  {
    re: /^(available |earliest )?start date$|\bavailable to start\b|\bearliest start\b|\bwhen can you start\b|\bearliest\b.*\bstart\b/,
    key: 'preferences.startDate',
    kinds: [...TEXT, 'date'], // 日期框要一个完整的日期，见 fieldMatcher.dateFor
  },

  // ---- EEO（Greenhouse 的 hispanic_ethnicity 是单独一题，要放在 race 前面）----
  { re: /\bgender\b|^sex$/, key: 'eeo.gender', kinds: CHOICE },
  { re: /\bhispanic\b|\blatin[oax]\b/, key: 'eeo.hispanicLatino', kinds: CHOICE },
  { re: /\b(race|racial|ethnicity)\b/, key: 'eeo.race', kinds: CHOICE },
  { re: /\bveteran\b/, key: 'eeo.veteran', kinds: CHOICE },
  // 面试时需不需要无障碍安排，不是 EEO 的残障身份题
  { re: /\bdisabilit/, key: 'eeo.disability', kinds: CHOICE, unless: /\baccommodat/ },
];

/** 规则和答案库用的题目文字：规范化，去掉 "(optional)" 和开头的题号 */
export function normLabel(label: string): string {
  return normText(label)
    .replace(/^(q ?)?\d+ /, '')
    .replace(/^optional\b ?|\boptional$/g, '')
    .trim();
}

/**
 * 答案库的 key：规范化的题目，有说明文字时连说明一起。像 Anduril 的 “CONFLICT OF INTEREST” 只是个标题，
 * 真正的问题写在说明里；只按标题存的话，换一家公司同样的标题问的可能是别的事。
 * 存（background）和查（fieldMatcher）都用这一个函数；长度按消息里的上限先截，两边才对得上。题目是空的返回 ''
 */
export function answerKey(label: string, description?: string): string {
  const question = normLabel(label.slice(0, 2000));
  const more = description ? normText(description.slice(0, 4000)) : '';
  return question && more ? `${question} ${more}` : question;
}

/** 第一条正则命中的规则；没有命中返回 undefined */
export function findRule(normalizedLabel: string): Rule | undefined {
  return RULES.find((r) => r.re.test(normalizedLabel));
}
