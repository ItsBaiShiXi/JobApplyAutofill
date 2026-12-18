// 规则里的 key → profile 里的值。值缺失（''、null、没有这一条）时返回 undefined，规则就不填。
// 有几个是派生的：全名、"城市, 州"、毕业年月、U.S. person、“无需 sponsorship 即可工作”；没有别名时用名字。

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

export type ProfileKey =
  | 'personal.firstName'
  | 'personal.lastName'
  | 'personal.fullName'
  | 'personal.preferredName'
  | 'personal.email'
  | 'personal.phone'
  | 'personal.location.city'
  | 'personal.location.state'
  | 'personal.location.cityState'
  | 'personal.location.country'
  | 'personal.location.zip'
  | 'links.linkedin'
  | 'links.github'
  | 'links.portfolio'
  | 'experience.current.company'
  | 'experience.current.title'
  | 'education.0.school'
  | 'education.0.degree'
  | 'education.0.major'
  | 'education.0.gpa'
  | 'education.0.end'
  | 'education.0.endYear'
  | 'education.0.endMonth'
  | 'education.0.startYear'
  | 'education.0.startMonth'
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
  | 'eeo.veteran'
  | 'eeo.disability'
  | 'answers.how_did_you_hear';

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
  if (/^(bachelor|b ?s|b ?a|b ?sc|b ?eng|b ?e)\b/.test(d)) return ["Bachelor's Degree", "Bachelor's", 'Bachelor'];
  if (/^mba\b|business administration/.test(d)) return ['MBA', "Master's Degree", 'Master of Business Administration'];
  if (/^(master|m ?s|m ?a|m ?sc|m ?eng)\b/.test(d)) return ["Master's Degree", "Master's", 'Master'];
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

/**
 * "城市, 州" 的其他写法。Greenhouse 的城市下拉写全名（"San Francisco, California, United States"），
 * 所以美国的州缩写展开成全名，国家写成 "United States"
 */
function cityStateAlternatives(city: string, state: string, country: string): string[] {
  const inUS = country.trim() === '' || countryAlternatives(country).length > 0;
  const stateName = (inUS ? US_STATES.get(state.trim().toUpperCase()) : undefined) ?? state.trim();
  const countryName = inUS ? 'United States' : country.trim();
  const forms = [
    countryName ? `${city}, ${stateName}, ${countryName}` : '',
    `${city}, ${stateName}`,
    country.trim() ? `${city}, ${state}, ${country}` : '',
  ].map((f) => f.trim());
  return [...new Set(forms)].filter((f) => f && f !== `${city}, ${state}`.trim());
}

export function profileValue(profile: Profile, key: ProfileKey): ProfileValue | undefined {
  const { personal, links, workAuth: w, preferences, eeo } = profile;
  const loc = personal.location;
  const edu = profile.education[0];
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
    case 'education.0.school':
      return edu ? exactText(edu.school) : undefined;
    case 'education.0.degree':
      return edu ? text(edu.degree, degreeAlternatives(edu.degree)) : undefined;
    case 'education.0.major':
      return edu ? text(edu.major) : undefined;
    case 'education.0.gpa':
      return edu ? text(edu.gpa) : undefined;
    case 'education.0.end':
      return edu ? { type: 'month', ym: edu.end } : undefined;
    case 'education.0.endYear':
      return edu ? year(edu.end) : undefined;
    case 'education.0.endMonth':
      return edu ? monthName(edu.end) : undefined;
    case 'education.0.startYear':
      return edu ? year(edu.start) : undefined;
    case 'education.0.startMonth':
      return edu ? monthName(edu.start) : undefined;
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
      return text(eeo.gender);
    case 'eeo.hispanicLatino':
      return text(eeo.hispanicLatino);
    case 'eeo.race':
      return text(eeo.race);
    case 'eeo.veteran':
      return text(eeo.veteran);
    case 'eeo.disability':
      return text(eeo.disability);
    case 'answers.how_did_you_hear':
      return text(profile.answers['how_did_you_hear'] ?? '');
  }
}
