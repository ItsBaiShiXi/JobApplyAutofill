import { z } from 'zod';

// Profile：我是谁。存在 chrome.storage.local（见 utils/storage.ts），options 页编辑，可导出导入 JSON 备份。
//
// 约定：
// - 可选的文本字段用空字符串 '' 表示“没填”，不用 undefined，表单和 JSON 都更好处理
// - 年月统一存成 YYYY-MM，填表时再由引擎转换成各 ATS 要的格式
// - 敏感事实（workAuth）没有默认值，必须明确填写

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_OR_EMPTY = /^(\d{4}-(0[1-9]|1[0-2]))?$/;

const text = z.string().trim();
const required = text.min(1, 'Required');
const optText = text.default('');
const month = text.regex(MONTH, 'Use YYYY-MM');
const optMonth = text.regex(MONTH_OR_EMPTY, 'Use YYYY-MM or leave empty').default('');
const optUrl = z.union([z.literal(''), z.httpUrl()]).default('');

const EducationSchema = z.object({
  school: required,
  degree: required, // "Bachelor of Science"
  major: required,
  start: optMonth,
  end: month, // 毕业时间（在读就填预计毕业时间）
  gpa: optText,
});

const ExperienceSchema = z
  .object({
    company: required,
    title: required,
    location: optText,
    start: month,
    end: optMonth,
    current: z.boolean().default(false),
    bullets: z.array(required).default([]),
  })
  .refine((e) => (e.current ? e.end === '' : e.end !== ''), {
    message: 'Set an end month, or mark as current (not both)',
    path: ['end'],
  });

const WorkAuthSchema = z
  .object({
    usCitizen: z.boolean(), // 也用来回答 ITAR / export control / "U.S. person" 类题目
    authorizedUS: z.boolean(),
    needsSponsorshipNow: z.boolean(),
    needsSponsorshipFuture: z.boolean(), // 语义是“现在或将来”，所以 now 为 true 时它也必须为 true
    clearance: optText,
    note: optText,
  })
  // 敏感事实的自洽检查：防止手滑填出互相矛盾的答案
  .refine((w) => !w.usCitizen || w.authorizedUS, {
    message: 'A U.S. citizen is authorized to work in the U.S.',
    path: ['authorizedUS'],
  })
  .refine((w) => !w.usCitizen || (!w.needsSponsorshipNow && !w.needsSponsorshipFuture), {
    message: 'A U.S. citizen does not need sponsorship',
    path: ['needsSponsorshipNow'],
  })
  .refine((w) => !w.needsSponsorshipNow || w.needsSponsorshipFuture, {
    message: 'needsSponsorshipFuture means "now or in the future", so it must be true when needsSponsorshipNow is',
    path: ['needsSponsorshipFuture'],
  });

export const ProfileSchema = z.object({
  personal: z.object({
    firstName: required,
    lastName: required,
    preferredName: optText,
    email: z.email(),
    phone: required,
    location: z.object({
      city: required,
      state: required,
      country: required,
      zip: optText,
    }),
  }),
  // prefault：缺省时把 {} 送进去解析，让里面每个字段各自的默认值生效
  links: z
    .object({
      linkedin: optUrl,
      github: optUrl,
      portfolio: optUrl,
      other: z.array(z.httpUrl()).default([]),
    })
    .prefault({}),
  education: z.array(EducationSchema).default([]),
  experience: z.array(ExperienceSchema).default([]),
  workAuth: WorkAuthSchema,
  preferences: z
    .object({
      relocate: z.boolean().nullable().default(null), // null = 不确定，规则不会自动答
      remote: z.enum(['remote', 'hybrid', 'onsite', 'any']).default('any'),
      startDate: optText,
      salaryExpectation: optText, // 只作参考：薪资题每次手填，不交给 LLM
      // “How did you hear about us?”：按优先级排的来源，选项里有哪个就选哪个（例如 "Company website"、
      // "LinkedIn"、"Other"）；文本题填第一项。都对不上就不填
      howDidYouHear: z.array(required).default([]),
    })
    .prefault({}),
  // 每项可以填选项原文，例如 "Decline to self-identify"；空字符串 = 没填，规则跳过
  eeo: z
    .object({
      gender: optText,
      hispanicLatino: optText,
      race: optText,
      veteran: optText,
      disability: optText,
    })
    .prefault({}),
  answers: z.record(z.string(), z.string()).default({}), // 答案库：归一化 label → 答案
  skills: z.array(required).default([]),
  summary: optText, // 给 LLM 用的个人简介，200–400 词
});

/** 解析后的 profile（默认值都已填上） */
export type Profile = z.output<typeof ProfileSchema>;
/** 可以交给 ProfileSchema 解析的输入（有默认值的字段可省略） */
export type ProfileInput = z.input<typeof ProfileSchema>;

/**
 * options 页“Load template”用的空白模板：列出所有字段。
 * 必填项留空、workAuth 填 null，不改就通不过校验，避免把模板原样存进去。
 */
export function profileTemplate(): Record<keyof ProfileInput, unknown> {
  return {
    personal: {
      firstName: '',
      lastName: '',
      preferredName: '',
      email: '',
      phone: '',
      location: { city: '', state: '', country: 'United States', zip: '' },
    },
    links: { linkedin: '', github: '', portfolio: '', other: [] },
    education: [{ school: '', degree: '', major: '', start: '', end: '', gpa: '' }],
    experience: [{ company: '', title: '', location: '', start: '', end: '', current: false, bullets: [] }],
    workAuth: {
      usCitizen: null,
      authorizedUS: null,
      needsSponsorshipNow: null,
      needsSponsorshipFuture: null,
      clearance: '',
      note: '',
    },
    preferences: { relocate: null, remote: 'any', startDate: '', salaryExpectation: '', howDidYouHear: [] },
    eeo: { gender: '', hispanicLatino: '', race: '', veteran: '', disability: '' },
    answers: {},
    skills: [],
    summary: '',
  };
}

export type ProfileResult = { ok: true; profile: Profile } | { ok: false; errors: string[] };

export function parseProfile(input: unknown): ProfileResult {
  const result = ProfileSchema.safeParse(input);
  if (result.success) return { ok: true, profile: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`),
  };
}

export function parseProfileJson(json: string): ProfileResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (e) {
    return { ok: false, errors: [`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  return parseProfile(data);
}

export function exportProfileJson(profile: Profile): string {
  return JSON.stringify(profile, null, 2) + '\n';
}

/** 派生字段：只有一个 "Full name" 框的表单（如 Lever）用 */
export function fullName(profile: Profile): string {
  return `${profile.personal.firstName} ${profile.personal.lastName}`;
}
