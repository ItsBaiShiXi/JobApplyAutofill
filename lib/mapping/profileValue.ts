// 规则里的 key → profile 里的值。值缺失（''、null、没有这一条）时返回 undefined，规则就不填。
// 有几个是派生的：全名、不带国家区号的电话、"城市, 州"、毕业年月、U.S. person、“无需 sponsorship 即可工作”；没有别名时用名字。
// meta.today 不来自 profile：今天的日期（残障自我认定表的签名日期）。

import type { Profile } from '@/utils/profile';
import { normText } from '@/lib/engine/pickOption';
import { US_STATES } from './usStates';

export type ProfileValue =
  /**
   * alternatives：挑选项时，原文匹配不上再依次试的写法（例如 "Bachelor of Science" → "Bachelor's Degree"）。
   * exact：挑选项只认精确匹配。地名、校名可能是别的选项的一部分（"San Francisco" 在 "South San Francisco" 里），
   * 按单词宽松匹配会选错
   */
  | { type: 'text'; text: string; alternatives?: string[]; exact?: true }
  | { type: 'bool'; value: boolean }
  /** 年月，YYYY-MM */
  | { type: 'month'; ym: string };

/** 经历 / 教育的第几条（从 0 起）的哪一项："experience.1.company"、"education.0.end"。Workday 的经历块按块的顺序用 */
export const EXPERIENCE_SLOTS = ['title', 'company', 'location', 'current', 'start', 'end', 'description'] as const;
export const EDUCATION_SLOTS = ['school', 'degree', 'major', 'gpa', 'start', 'end', 'startYear', 'startMonth', 'endYear', 'endMonth'] as const;
export type ExperienceSlot = (typeof EXPERIENCE_SLOTS)[number];
export type EducationSlot = (typeof EDUCATION_SLOTS)[number];
export type EntryKey = `experience.${number}.${ExperienceSlot}` | `education.${number}.${EducationSlot}`;

export type ProfileKey =
  | EntryKey
  | 'personal.firstName'
  | 'personal.lastName'
  | 'personal.fullName'
  | 'personal.preferredName'
  | 'personal.email'
  | 'personal.phone'
  /** 不带国家区号的电话：表单另有一栏“国家区号”时用（Workday） */
  | 'personal.phoneNational'
  | 'personal.location.city'
  | 'personal.location.state'
  | 'personal.location.cityState'
  | 'personal.location.country'
  | 'personal.location.zip'
  | 'personal.location.inUS'
  | 'links.linkedin'
  | 'links.github'
  | 'links.portfolio'
  | 'experience.current.company'
  | 'experience.current.title'
  | 'workAuth.usCitizen'
  | 'workAuth.usPerson'
  | 'workAuth.authorizedUS'
  | 'workAuth.authorizedWithoutSponsorship'
  | 'workAuth.needsSponsorshipNow'
  | 'workAuth.needsSponsorshipFuture'
  | 'preferences.relocate'
  | 'preferences.startDate'
  | 'eeo.gender'
  | 'eeo.hispanicLatino'
  | 'eeo.race'
  | 'eeo.raceEthnicity'
  | 'eeo.veteran'
  | 'eeo.disability'
  | 'preferences.howDidYouHear'
  | 'meta.today';

export const MONTHS = [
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
] as const;

const text = (s: string, alternatives?: string[]): ProfileValue | undefined =>
  s.trim() === '' ? undefined : { type: 'text', text: s.trim(), ...(alternatives?.length ? { alternatives } : {}) };
/** 只认精确匹配的文字值 */
const exactText = (s: string, alternatives?: string[]): ProfileValue | undefined => {
  const value = text(s, alternatives);
  return value?.type === 'text' ? { ...value, exact: true } : value;
};
const bool = (b: boolean | null | undefined): ProfileValue | undefined =>
  b === null || b === undefined ? undefined : { type: 'bool', value: b };

/** "2024-05" → "2024"；空的返回 undefined */
const year = (ym: string): ProfileValue | undefined => text(ym.slice(0, 4));

/** "2024-05" → "May"，备选 "05"、"5"、"May"（下拉里月份的几种写法） */
function monthName(ym: string): ProfileValue | undefined {
  const mm = ym.slice(5, 7);
  const name = MONTHS[Number(mm) - 1];
  return name ? text(name, [mm, String(Number(mm)), name.slice(0, 3)]) : undefined;
}

/** 学位的常见写法，按优先级。"Bachelor of Science" 在 Greenhouse 的选项里叫 "Bachelor's Degree" */
export function degreeAlternatives(degree: string): string[] {
  const d = normText(degree);
  if (/^(bachelor|b ?s|b ?a|b ?sc|b ?eng|b ?e)\b/.test(d)) return ["Bachelor's Degree", "Bachelor's", 'Bachelor', 'Bachelors'];
  if (/^mba\b|business administration/.test(d)) return ['MBA', "Master's Degree", 'Master of Business Administration'];
  if (/^(master|m ?s|m ?a|m ?sc|m ?eng)\b/.test(d)) return ["Master's Degree", "Master's", 'Master', 'Masters'];
  if (/^(ph ?d|doctor)/.test(d)) return ['Doctorate', 'Ph.D.', 'PhD', 'Doctor of Philosophy'];
  if (/^associate/.test(d)) return ["Associate's Degree", "Associate's", 'Associate'];
  return [];
}

/** "United States" 的各种写法 */
function countryAlternatives(country: string): string[] {
  const c = normText(country);
  return ['us', 'usa', 'u s', 'u s a', 'united states', 'united states of america'].includes(c)
    ? ['United States', 'United States of America', 'USA', 'US']
    : [];
}

/** 校名的另一种写法：Greenhouse 的学校列表写 "University of California - Berkeley"，按原文搜索，逗号版搜不到 */
function schoolAlternatives(school: string): string[] {
  const s = school.trim();
  const forms = [s.replace(/\s*,\s*/g, ' - '), s.replace(/\s+-\s+/g, ', ')];
  return [...new Set(forms)].filter((f) => f !== s);
}

/** 性别的另一种写法：有的问卷的选项是 Woman / Man（Discord 的 "Gender Identity"） */
function genderAlternatives(gender: string): string[] {
  const forms: Record<string, string> = { female: 'Woman', woman: 'Female', male: 'Man', man: 'Male' };
  const other = forms[normText(gender)];
  return other ? [other] : [];
}

// 具体的族裔 → 上一级的类别，从具体到笼统。选项写法各家不同：有的只有 "Asian"，
// 有的分 "East Asian" / "South Asian" / "Southeast Asian"，有的列到 "Chinese"。只往上推，不往下猜
const EAST_ASIAN = ['chinese', 'taiwanese', 'japanese', 'korean', 'mongolian', 'hong konger'];
const SOUTH_ASIAN = ['indian', 'pakistani', 'bangladeshi', 'sri lankan', 'nepali', 'nepalese', 'bhutanese'];
const SOUTHEAST_ASIAN = [
  'vietnamese',
  'filipino',
  'thai',
  'cambodian',
  'laotian',
  'hmong',
  'burmese',
  'malaysian',
  'indonesian',
  'singaporean',
];
const RACE_PARENTS: ReadonlyMap<string, string[]> = new Map([
  ...EAST_ASIAN.map((r): [string, string[]] => [r, ['East Asian', 'Asian']]),
  ...SOUTH_ASIAN.map((r): [string, string[]] => [r, ['South Asian', 'Asian']]),
  ...SOUTHEAST_ASIAN.map((r): [string, string[]] => [r, ['Southeast Asian', 'Asian']]),
  ['east asian', ['Asian']],
  ['south asian', ['Asian']],
  ['southeast asian', ['Asian']],
]);

/** race 的上一级写法（"Chinese" → "East Asian"、"Asian"）。整个值精确比较："American Indian" 不是 "Indian" */
export function raceAlternatives(race: string): string[] {
  return RACE_PARENTS.get(normText(race)) ?? [];
}

// “不是退伍军人”的几种说法。不是退伍军人当然也不是受保护的退伍军人，所以可以选 "I am not a protected veteran"；
// 反过来不行：不是受保护的退伍军人，可能仍是退伍军人（Zoox 的选项是 "I am a veteran / I am not a veteran"）
const NOT_VETERAN = /^(i am |i m )?not a veteran$/;
const NOT_VETERAN_FORMS = [
  'I am not a veteran',
  'I am not a protected veteran',
  "I'm not a veteran",
  "I'm not a protected veteran",
  'Not a veteran',
  'Not a protected veteran',
];

/**
 * 退伍军人题。“不是退伍军人”只认精确匹配：宽松匹配里 "I am not a veteran" 的每个词都出现在
 * "I am a veteran, but not a protected veteran" 里，会选反
 */
function veteran(v: string): ProfileValue | undefined {
  if (!NOT_VETERAN.test(normText(v))) return text(v);
  return exactText(v, NOT_VETERAN_FORMS.filter((f) => normText(f) !== normText(v)));
}

/** 今天的日期，MM/DD/YYYY（Lever 残障表签名日期的格式） */
function today(): ProfileValue | undefined {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return text(`${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()}`);
}

// how did you hear 的来源在选项里的常见写法（键是 normText 后的来源；不在表里的来源，比如 Indeed、Other，
// 按原文匹配）。宽松匹配按整词比，
// 选项里多出来的词不要紧（"Careers page" 认得出 "Company Careers Page"），单复数要分开写。
// 公司官网常写成 "<公司> Website"（"Anduril Website"、"Palantir Website"），"Website" 认得出；
// LinkedIn 有的分 "LinkedIn Job Postings" / "LinkedIn Advertising"，"LinkedIn" 有歧义时选前者
const COMPANY_WEBSITE = ['Company website', 'Careers page', 'Career page', 'Careers site', 'Career site', 'Website'];
const SOURCE_FORMS: ReadonlyMap<string, readonly string[]> = new Map([
  ...['company website', 'website', 'careers page', 'career site', 'careers site'].map(
    (k): [string, readonly string[]] => [k, COMPANY_WEBSITE],
  ),
  ['linkedin', ['LinkedIn', 'LinkedIn Job Postings', 'LinkedIn Job Posting', 'LinkedIn Jobs']],
  ['job board', ['Job board', 'Job boards']],
]);

/**
 * how did you hear：按我排的优先级把每个来源的常见写法依次排开，pickOptionIndex 按顺序试，
 * 第一个能唯一选中的就是答案；文本题填第一项
 */
function howDidYouHear(sources: readonly string[]): ProfileValue | undefined {
  const forms = sources.flatMap((s) => SOURCE_FORMS.get(normText(s)) ?? [s]);
  const [first] = sources;
  if (first === undefined) return undefined;
  return text(first, [...new Set(forms)].filter((f) => f !== first));
}

const DECLINE = /^(decline|i decline|prefer not|i prefer not|i (do not|don t) wish)\b/;

/**
 * 一题里同时问 race 和是不是 Hispanic（Lever 的 EEO 问卷：选项是 "Hispanic or Latino"、
 * "Asian (Not Hispanic or Latino)"……）。是 Hispanic → "Hispanic or Latino"；不是 → 按 race 挑
 * （"Asian" 宽松匹配到 "Asian (Not Hispanic or Latino)"）。Hispanic 没填或拒答时，
 * 挑带 "(Not Hispanic or Latino)" 的选项等于替我答了，放弃；只有 race 也是拒答时照填（选拒答那一项）
 */
function raceEthnicity(hispanic: string, race: string): ProfileValue | undefined {
  const h = normText(hispanic);
  if (/^(yes|hispanic or latin[oax])\b/.test(h)) return text('Hispanic or Latino');
  if (/^(no|not hispanic)\b/.test(h)) return text(race, raceAlternatives(race));
  return DECLINE.test(normText(race)) ? text(race) : undefined;
}

/**
 * "城市, 州" 的其他写法。Greenhouse 的城市下拉写全名（"San Francisco, California, United States"），
 * 所以美国的州缩写展开成全名，国家写成 "United States"；Lever 的地点联想写 "San Francisco, CA, USA"
 */
function cityStateAlternatives(city: string, state: string, country: string): string[] {
  const inUS = country.trim() === '' || countryAlternatives(country).length > 0;
  const stateName = (inUS ? US_STATES.get(state.trim().toUpperCase()) : undefined) ?? state.trim();
  const countryName = inUS ? 'United States' : country.trim();
  const forms = [
    countryName ? `${city}, ${stateName}, ${countryName}` : '',
    `${city}, ${stateName}`,
    country.trim() ? `${city}, ${state}, ${country}` : '',
    inUS && state.trim() ? `${city}, ${state.trim()}, USA` : '',
  ].map((f) => f.trim());
  return [...new Set(forms)].filter((f) => f && f !== `${city}, ${state}`.trim());
}

/**
 * 去掉开头的国家区号："+1 415 555 0100" → "415 555 0100"。只认两种写法：
 * "+区号" 后面跟空格、横线或点；"+1" 后面正好 10 位（北美）。别的 "+..." 连写分不清区号几位，返回 undefined（不填）。
 * 没有 "+" 的原样返回：本来就不带区号
 */
export function nationalPhone(phone: string): string | undefined {
  const p = phone.trim();
  if (p === '') return undefined;
  if (!p.startsWith('+')) return p;
  const separated = /^\+\d{1,3}[\s.-]+(\S.*)$/.exec(p);
  if (separated) return separated[1];
  const digits = p.replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : undefined;
}

const ENTRY_KEY = /^(experience|education)\.(\d+)\.([A-Za-z]+)$/;

const isEntryKey = (key: ProfileKey): key is EntryKey => ENTRY_KEY.test(key);
const isSlot = <T extends string>(slots: readonly T[], slot: string): slot is T => (slots as readonly string[]).includes(slot);

/** 年月：空的返回 undefined */
const ym = (value: string): ProfileValue | undefined => (value.trim() === '' ? undefined : { type: 'month', ym: value.trim() });

function experienceValue(job: Profile['experience'][number], slot: ExperienceSlot): ProfileValue | undefined {
  switch (slot) {
    case 'title':
      return text(job.title);
    case 'company':
      return text(job.company);
    case 'location':
      return text(job.location);
    case 'current':
      return bool(job.current);
    case 'start':
      return ym(job.start);
    case 'end':
      return ym(job.end); // 在职的没有结束时间
    case 'description':
      return text(job.bullets.join('\n')); // 一条一行
  }
}

function educationValue(edu: Profile['education'][number], slot: EducationSlot): ProfileValue | undefined {
  switch (slot) {
    case 'school':
      return exactText(edu.school, schoolAlternatives(edu.school));
    case 'degree':
      return text(edu.degree, degreeAlternatives(edu.degree));
    case 'major':
      return text(edu.major);
    case 'gpa':
      return text(edu.gpa);
    case 'start':
      return ym(edu.start);
    case 'end':
      return ym(edu.end);
    case 'startYear':
      return year(edu.start);
    case 'startMonth':
      return monthName(edu.start);
    case 'endYear':
      return year(edu.end);
    case 'endMonth':
      return monthName(edu.end);
  }
}

/** "experience.1.company" → 第 2 份工作的公司；没有这一条返回 undefined */
function entryValue(profile: Profile, key: EntryKey): ProfileValue | undefined {
  const [, list = '', n = '', slot = ''] = ENTRY_KEY.exec(key) ?? [];
  const index = Number(n);
  if (list === 'experience') {
    const job = profile.experience[index];
    return job && isSlot(EXPERIENCE_SLOTS, slot) ? experienceValue(job, slot) : undefined;
  }
  const edu = profile.education[index];
  return edu && isSlot(EDUCATION_SLOTS, slot) ? educationValue(edu, slot) : undefined;
}

export function profileValue(profile: Profile, key: ProfileKey): ProfileValue | undefined {
  if (isEntryKey(key)) return entryValue(profile, key);
  const { personal, links, workAuth: w, preferences, eeo } = profile;
  const loc = personal.location;
  const job = profile.experience.find((e) => e.current);

  switch (key) {
    case 'personal.firstName':
      return text(personal.firstName);
    case 'personal.lastName':
      return text(personal.lastName);
    case 'personal.fullName':
      return text(`${personal.firstName} ${personal.lastName}`);
    case 'personal.preferredName':
      return text(personal.preferredName || personal.firstName); // 没有别名时，想被叫的就是名字本身
    case 'personal.email':
      return text(personal.email);
    case 'personal.phone':
      return text(personal.phone);
    case 'personal.phoneNational': {
      const national = nationalPhone(personal.phone);
      return national === undefined ? undefined : text(national);
    }
    case 'personal.location.city':
      return exactText(loc.city);
    case 'personal.location.state':
      return text(loc.state);
    case 'personal.location.cityState':
      return exactText(`${loc.city}, ${loc.state}`, cityStateAlternatives(loc.city, loc.state, loc.country));
    case 'personal.location.country':
      return text(loc.country, countryAlternatives(loc.country));
    case 'personal.location.zip':
      return text(loc.zip);
    case 'personal.location.inUS':
      return loc.country.trim() ? bool(countryAlternatives(loc.country).length > 0) : undefined;
    case 'links.linkedin':
      return text(links.linkedin);
    case 'links.github':
      return text(links.github);
    case 'links.portfolio':
      return text(links.portfolio);
    case 'experience.current.company':
      return job ? text(job.company) : undefined; // 没有在职的工作就不填，不拿实习凑数
    case 'experience.current.title':
      return job ? text(job.title) : undefined;
    case 'workAuth.usCitizen':
      return bool(w.usCitizen);
    // ITAR / export control 里的 "U.S. person" 也包括绿卡持有者、难民、庇护者。
    // profile 里只记了是不是公民，所以非公民时不知道答案，放弃
    case 'workAuth.usPerson':
      return w.usCitizen ? bool(true) : undefined;
    case 'workAuth.authorizedUS':
      return bool(w.authorizedUS);
    // “无需 sponsorship 即可在美国工作”：没有授权 → 否；有授权且将来也不需要 → 是；
    // 现在有授权但将来需要（OPT 之类）→ 题目的意思拿不准，放弃
    case 'workAuth.authorizedWithoutSponsorship':
      if (!w.authorizedUS) return bool(false);
      return w.needsSponsorshipFuture ? undefined : bool(true);
    case 'workAuth.needsSponsorshipNow':
      return bool(w.needsSponsorshipNow);
    case 'workAuth.needsSponsorshipFuture':
      return bool(w.needsSponsorshipFuture);
    case 'preferences.relocate':
      return bool(preferences.relocate); // null = 没想好，不答
    case 'preferences.startDate':
      return text(preferences.startDate);
    case 'eeo.gender':
      return text(eeo.gender, genderAlternatives(eeo.gender));
    case 'eeo.hispanicLatino':
      return text(eeo.hispanicLatino);
    case 'eeo.race':
      return text(eeo.race, raceAlternatives(eeo.race));
    case 'eeo.raceEthnicity':
      return raceEthnicity(eeo.hispanicLatino, eeo.race);
    case 'eeo.veteran':
      return veteran(eeo.veteran);
    case 'eeo.disability':
      return text(eeo.disability);
    case 'preferences.howDidYouHear':
      return howDidYouHear(preferences.howDidYouHear);
    case 'meta.today':
      return today();
  }
}
