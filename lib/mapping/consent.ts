// 同意 / 确认类题（sensitive.ts 里的 consent）再分三种。2026-12-20 我决定：自动同意，仲裁除外。
// - arbitration：仲裁协议（同意 = 放弃上法院的权利）。从不自动同意：浮层里列出来，我点一下才同意
// - choice：真正的选择，选“不同意”也照样能申请：短信 / 营销订阅、职位提醒、以后的职位、
//   面试录音 / AI 记录员、保留资料。不填，留给我
// - acknowledge：申请要我确认的：AI 使用政策、隐私声明、“我已阅读 / 我确认 / 我保证所填属实”、同意处理我的资料。
//   设置里开着“自动同意”时，必答的由 Fill 选“同意”，浮层里单独列出来
// 背景调查、信用调查、药检的授权，题目还碰到工作授权 / EEO / 薪资的（"I certify that I am authorized to work…"），
// 和拿不准的（像同意类、又哪种都不像）返回 undefined：留给我。
// 不交给 LLM（硬规则）。输入是规范化过的文字：题目用 normLabel，说明用 normText。

import { isPlaceholderOption, normText } from '@/lib/engine/pickOption';
import { otherSensitiveCategory } from './sensitive';

export type ConsentKind = 'arbitration' | 'choice' | 'acknowledge';

const ARBITRATION = /\barbitrat/;
const SCREENING = /\b(background (check|screening|investigation)s?|criminal|credit (check|report)s?|drug (test|screen)\w*)\b/;
const CHOICE =
  /\b(text messages?|sms|opt (in|out)|marketing|newsletters?|job alerts?|future (jobs?|roles?|positions?|openings?|opportunit\w*)|talent (pool|community|network)|record\w*|transcri\w*|note ?tak\w*|retain\w*|contact me)\b/;
const ACKNOWLEDGE =
  /\b(acknowledg\w*|consent|attest|certify|i (have read|understand|agree|confirm)|i hereby|you agree|terms (and )?conditions|privacy (policy|notice|statement)|ai (policy|guidelines?)|check this box to (confirm|acknowledge|agree|accept|certify)|confirm the (statement|terms|information) above)\b/;

/** 说明文字里提到仲裁、背景调查、录音这类，也按它算（宁可留给我） */
export function consentKind(label: string, description = ''): ConsentKind | undefined {
  const all = `${label} ${description}`;
  if (ARBITRATION.test(all)) return 'arbitration';
  if (SCREENING.test(all)) return undefined;
  if (otherSensitiveCategory(label)) return undefined;
  if (CHOICE.test(all)) return 'choice';
  if (ACKNOWLEDGE.test(label)) return 'acknowledge';
  return undefined;
}

const NEGATIVE = /\b(no|not|don t|do not|decline|disagree|refuse|withdraw|deny)\b/;
const AFFIRMATIVE =
  /^(yes|i agree|agree|i accept|accept|i acknowledge|acknowledge\w*|i understand|understood|i confirm|confirm\w*|i consent|consent|i certify|certify|i have read|i will read|ok|okay|true)\b/;

/**
 * 选项里表示“同意”的那一项。不是否定的只有一项时就是它（"Yes" / "No"；仲裁题只有一个选项）；
 * 有好几项时只认以 Yes / I agree / I acknowledge 之类开头、而且只有一项的。拿不准返回 undefined
 */
export function agreeOptionIndex(options: readonly string[]): number | undefined {
  const real = options
    .map((text, index) => ({ index, text: normText(text) }))
    .filter((o) => o.text !== '' && !isPlaceholderOption(o.text));
  const positive = real.filter((o) => !NEGATIVE.test(o.text));
  if (positive.length === 1) return positive[0]?.index;
  const agree = positive.filter((o) => AFFIRMATIVE.test(o.text));
  return agree.length === 1 ? agree[0]?.index : undefined;
}
