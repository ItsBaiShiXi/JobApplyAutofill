// 敏感题识别：范围故意比 RULES 宽，宁可把普通题误判成敏感题。
// - 规则认得出的敏感题照常自动填（rules.ts）
// - 规则认不出的：交给 LLM 时只附固定事实，结果永远进 Review、标“敏感”（Phase 3）
// - salary：每次手填
// - consent（仲裁、AI 政策、“我已阅读并同意”、短信订阅）：不交给 LLM；再分哪种、要不要自动同意见 consent.ts
// 输入是 normLabel 规范化过的题目文字（小写、无标点）。

export type SensitiveCategory = 'work_auth' | 'eeo' | 'background' | 'salary' | 'consent';

const SENSITIVE: [RegExp, SensitiveCategory][] = [
  [
    // 短信 / 职位提醒 / 人才库这类订阅也是要我点头的（Breezy："By providing your phone number you agree to receive … text messages … opt out"）。
    // Workday 的条款勾选框只写 "Check this box to confirm the statement above."，声明在上面（description）
    /\b(arbitrat\w*|acknowledg\w*|consent|attest|certify|i (have read|agree|understand|confirm|hereby)|you agree|terms (and )?conditions|privacy (policy|notice|statement)|ai (policy|guidelines?)|opt (in|out)|text messages?|sms|job alerts?|newsletters?|talent (pool|community|network)|check this box to (confirm|acknowledge|agree|accept|certify)|confirm the (statement|terms|information) above)\b/,
    'consent',
  ],
  [/\b(salary|compensation|pay range|expected pay|desired pay)\b/, 'salary'],
  [
    // eligible：Workable 的 "would you be legally eligible to begin employment immediately?"
    /\b(visa|sponsor\w*|authori[sz]\w*|eligib\w*|right to work|work permit|citizen\w*|h ?1 ?b|green card|permanent resident|immigration|itar|export controls?|u ?s persons?|clearance)\b/,
    'work_auth',
  ],
  [/\b(gender|sex|race|racial|ethnic\w*|hispanic|latin[oax]|veteran|disab\w*|pronouns?|orientation|transgender|lgbt\w*)\b/, 'eeo'],
  [/\b(criminal|convict\w*|felony|background check)\b/, 'background'],
];

export function sensitiveCategory(normalizedLabel: string): SensitiveCategory | undefined {
  return SENSITIVE.find(([re]) => re.test(normalizedLabel))?.[1];
}

/** 同意类以外还碰到哪个敏感话题："I certify that I am authorized to work in the U.S." 是工作授权题，不是走过场的确认 */
export function otherSensitiveCategory(normalizedLabel: string): Exclude<SensitiveCategory, 'consent'> | undefined {
  for (const [re, category] of SENSITIVE) {
    if (category !== 'consent' && re.test(normalizedLabel)) return category;
  }
  return undefined;
}
