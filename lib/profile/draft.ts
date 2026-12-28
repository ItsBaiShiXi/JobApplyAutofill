// 表单里正在填的 profile（设置页的表单、第一次使用的向导共用）。和 Profile 的不同：
// - 什么都可以先空着；是非题 null = 还没选，不预选
// - 列表（技能、经历要点、别的链接、来源）是一个文本框，一行一条
// - 不含答案库：答案库在 “Saved answers” 里改，存 profile 时从存着的那份原样带过去
// 校验只有一份：换成 profile 的样子交给 ProfileSchema，再把错误对回表单的格子。

import type { ZodError } from 'zod';
import { ProfileSchema, type Profile } from '@/utils/profile';

export type YesNo = boolean | null;

export type EducationDraft = { school: string; degree: string; major: string; start: string; end: string; gpa: string };
export type ExperienceDraft = {
  company: string;
  title: string;
  location: string;
  start: string;
  end: string;
  current: boolean;
  bullets: string;
};

export type ProfileDraft = {
  personal: {
    firstName: string;
    lastName: string;
    preferredName: string;
    email: string;
    phone: string;
    location: { city: string; state: string; country: string; zip: string };
  };
  links: { linkedin: string; github: string; portfolio: string; other: string };
  education: EducationDraft[];
  experience: ExperienceDraft[];
  workAuth: {
    usCitizen: YesNo;
    authorizedUS: YesNo;
    needsSponsorshipNow: YesNo;
    needsSponsorshipFuture: YesNo;
    clearance: string;
    note: string;
  };
  preferences: {
    relocate: YesNo;
    remote: Profile['preferences']['remote'];
    startDate: string;
    salaryExpectation: string;
    howDidYouHear: string;
  };
  eeo: Profile['eeo'];
  skills: string;
  summary: string;
};

export const emptyEducation = (): EducationDraft => ({ school: '', degree: '', major: '', start: '', end: '', gpa: '' });
export const emptyExperience = (): ExperienceDraft => ({
  company: '',
  title: '',
  location: '',
  start: '',
  end: '',
  current: false,
  bullets: '',
});

export function emptyDraft(): ProfileDraft {
  return {
    personal: {
      firstName: '',
      lastName: '',
      preferredName: '',
      email: '',
      phone: '',
      location: { city: '', state: '', country: 'United States', zip: '' },
    },
    links: { linkedin: '', github: '', portfolio: '', other: '' },
    education: [],
    experience: [],
    workAuth: {
      usCitizen: null,
      authorizedUS: null,
      needsSponsorshipNow: null,
      needsSponsorshipFuture: null,
      clearance: '',
      note: '',
    },
    preferences: { relocate: null, remote: 'any', startDate: '', salaryExpectation: '', howDidYouHear: '' },
    eeo: { gender: '', hispanicLatino: '', race: '', veteran: '', disability: '' },
    skills: '',
    summary: '',
  };
}

// 一条里面有换行的（导入的 JSON 里可能有）换成空格，不然存回去会变成两条
const toLines = (items: readonly string[]) => items.map((item) => item.replace(/\s*\n\s*/g, ' ')).join('\n');
const fromLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export function toDraft(profile: Profile): ProfileDraft {
  const { answers: _answers, links, experience, preferences, skills, ...rest } = structuredClone(profile);
  return {
    ...rest,
    links: { ...links, other: toLines(links.other) },
    experience: experience.map((e) => ({ ...e, bullets: toLines(e.bullets) })),
    preferences: { ...preferences, howDidYouHear: toLines(preferences.howDidYouHear) },
    skills: toLines(skills),
  };
}

/** 没写 https:// 的链接替我补上（"linkedin.com/in/ada"） */
function fixUrl(text: string): string {
  const url = text.trim();
  return url && !/^[a-z][a-z0-9+.-]*:/i.test(url) ? `https://${url}` : url;
}

const isBlank = (entry: object) => Object.values(entry).every((v) => v === false || (typeof v === 'string' && v.trim() === ''));

/** 去掉整条都空着的；at[i] = 留下的第 i 条原来是第几条 */
function dropBlank<T extends object>(entries: readonly T[]): { kept: T[]; at: number[] } {
  const at = entries.flatMap((entry, i) => (isBlank(entry) ? [] : [i]));
  return { kept: entries.filter((entry) => !isBlank(entry)), at };
}

/** 表单哪一格有什么问题：格子的名字和 ProfileDraft 的路径一样（"experience.0.company"），一格只留第一个问题 */
export type DraftErrors = ReadonlyMap<string, string>;

export type DraftResult = { ok: true; profile: Profile } | { ok: false; errors: DraftErrors };

/** answers：存着的答案库，原样带进新的 profile */
export function fromDraft(draft: ProfileDraft, answers: Profile['answers'] = {}): DraftResult {
  const { links, preferences } = draft;
  const education = dropBlank(draft.education);
  const experience = dropBlank(draft.experience);
  const result = ProfileSchema.safeParse({
    ...draft,
    links: {
      linkedin: fixUrl(links.linkedin),
      github: fixUrl(links.github),
      portfolio: fixUrl(links.portfolio),
      other: fromLines(links.other).map(fixUrl),
    },
    education: education.kept,
    experience: experience.kept.map((e) => ({ ...e, bullets: fromLines(e.bullets) })),
    preferences: { ...preferences, howDidYouHear: fromLines(preferences.howDidYouHear) },
    skills: fromLines(draft.skills),
    answers,
  });
  if (result.success) return { ok: true, profile: result.data };
  return { ok: false, errors: errorsByField(result.error, { education: education.at, experience: experience.at }) };
}

function errorsByField(error: ZodError, at: Record<'education' | 'experience', number[]>): DraftErrors {
  const errors = new Map<string, string>();
  for (const issue of error.issues) {
    const path = issue.path.map(String);
    const [group, index] = path;
    if ((group === 'education' || group === 'experience') && index !== undefined) path[1] = String(at[group][Number(index)] ?? index);
    // 一行一条的文本框：错误算在整个框上
    const last = path.at(-1);
    if (last !== undefined && /^\d+$/.test(last)) path.pop();
    const field = path.join('.');
    if (!errors.has(field)) errors.set(field, friendly(field, issue.code, issue.message));
  }
  return errors;
}

/** 给人看的说法；"Required" 由表单换成 “<题目> is required.” */
function friendly(field: string, code: string, message: string): string {
  if (field.startsWith('workAuth.') && code === 'invalid_type') return 'Choose Yes or No.';
  if (field === 'personal.email') return 'Enter an email address like you@example.com.';
  if (field.startsWith('links.')) return 'Enter a full link, like https://example.com/you.';
  if (/\.(start|end)$/.test(field) && message.startsWith('Use YYYY-MM')) return 'Pick a month and a year.';
  return message;
}

/** 从简历里读出来的：读不到的是空字符串 */
export type ResumeFacts = {
  personal: { firstName: string; lastName: string; email: string; phone: string; city: string; state: string; zip: string };
  links: { linkedin: string; github: string; portfolio: string };
  education: EducationDraft[];
  experience: ExperienceDraft[];
  skills: string[];
};

export const NO_FACTS: ResumeFacts = {
  personal: { firstName: '', lastName: '', email: '', phone: '', city: '', state: '', zip: '' },
  links: { linkedin: '', github: '', portfolio: '' },
  education: [],
  experience: [],
  skills: [],
};

/** 只填还空着的格子，我填过的不动；filled = 填了哪些（给我看的名字） */
export function mergeFacts(draft: ProfileDraft, facts: ResumeFacts): { draft: ProfileDraft; filled: string[] } {
  const next = structuredClone(draft);
  const filled: string[] = [];
  const put = <K extends string>(target: Record<K, string>, key: K, value: string, name: string) => {
    if (target[key].trim() !== '' || value === '') return;
    target[key] = value;
    filled.push(name);
  };
  const { personal, links } = facts;
  put(next.personal, 'firstName', personal.firstName, 'first name');
  put(next.personal, 'lastName', personal.lastName, 'last name');
  put(next.personal, 'email', personal.email, 'email');
  put(next.personal, 'phone', personal.phone, 'phone');
  put(next.personal.location, 'city', personal.city, 'city');
  put(next.personal.location, 'state', personal.state, 'state');
  put(next.personal.location, 'zip', personal.zip, 'ZIP code');
  put(next.links, 'linkedin', links.linkedin, 'LinkedIn');
  put(next.links, 'github', links.github, 'GitHub');
  put(next.links, 'portfolio', links.portfolio, 'portfolio');
  if (facts.education.length > 0 && next.education.every(isBlank)) {
    next.education = structuredClone(facts.education);
    filled.push('education');
  }
  if (facts.experience.length > 0 && next.experience.every(isBlank)) {
    next.experience = structuredClone(facts.experience);
    filled.push('experience');
  }
  if (facts.skills.length > 0 && next.skills.trim() === '') {
    next.skills = toLines(facts.skills);
    filled.push('skills');
  }
  return { draft: next, filled };
}
