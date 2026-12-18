// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FieldKind } from '@/lib/adapters/types';
import { labelFor } from '@/lib/engine/labelFor';
import { matchField } from '@/lib/mapping/fieldMatcher';
import { findRule, normLabel } from '@/lib/mapping/rules';
import { testProfile } from './testProfile';

const keyOf = (label: string) => findRule(normLabel(label))?.key;

describe('normLabel', () => {
  it('normalizes and drops "(optional)" and question numbers', () => {
    expect(normLabel('(Optional) Personal Preferences')).toBe('personal preferences');
    expect(normLabel('LinkedIn (optional)')).toBe('linkedin');
    expect(normLabel('3. Email Address')).toBe('email address');
    expect(normLabel('U.S. WORK AUTHORIZATION')).toBe('u s work authorization');
  });
});

describe('RULES: positive examples', () => {
  it.each([
    ['First Name', 'personal.firstName'],
    ['Legal First Name', 'personal.firstName'],
    ['Last Name', 'personal.lastName'],
    ['Family name', 'personal.lastName'],
    ['Full Name', 'personal.fullName'],
    ['Name', 'personal.fullName'],
    ['Preferred First Name', 'personal.preferredName'],
    ['Email', 'personal.email'],
    ['E-mail Address', 'personal.email'],
    ['Confirm Email', 'personal.email'],
    ['Phone', 'personal.phone'],
    ['Mobile Phone Number', 'personal.phone'],
    ['Cell phone', 'personal.phone'],
    ['LinkedIn Profile', 'links.linkedin'],
    ['LinkedIn URL', 'links.linkedin'],
    ['GitHub', 'links.github'],
    ['Website', 'links.portfolio'],
    ['Portfolio URL', 'links.portfolio'],
    ['Personal website', 'links.portfolio'],
    ['Current Company', 'experience.current.company'],
    ['Current Title', 'experience.current.title'],
    ['School', 'education.0.school'],
    ['University Name', 'education.0.school'],
    ['Degree', 'education.0.degree'],
    ['Highest Degree Obtained', 'education.0.degree'],
    ['Discipline', 'education.0.major'],
    ['Field of Study', 'education.0.major'],
    ['GPA', 'education.0.gpa'],
    ['Expected Graduation Date', 'education.0.end'],
    ['Graduation Year', 'education.0.endYear'],
    ['Location (City)', 'personal.location.cityState'],
    ['Where are you currently located?', 'personal.location.cityState'],
    ['City', 'personal.location.city'],
    ['Country', 'personal.location.country'],
    ['Zip Code', 'personal.location.zip'],
    ['Are you a U.S. citizen?', 'workAuth.usCitizen'],
    ['Are you a U.S. citizen or permanent resident?', 'workAuth.usPerson'],
    ['Are you a U.S. person as defined by ITAR?', 'workAuth.usPerson'],
    ['Are you legally authorized to work in the United States?', 'workAuth.authorizedUS'],
    ['Are you eligible to work in the U.S.?', 'workAuth.authorizedUS'],
    ['U.S. WORK AUTHORIZATION', 'workAuth.authorizedUS'],
    ['Are you authorized to work in the U.S. without the need for visa sponsorship?', 'workAuth.authorizedWithoutSponsorship'],
    ['Do you currently require sponsorship?', 'workAuth.needsSponsorshipNow'],
    ['Will you now or in the future require sponsorship?', 'workAuth.needsSponsorshipFuture'],
    ['Do you require visa sponsorship?', 'workAuth.needsSponsorshipFuture'],
    ['Will you require us to sponsor your visa?', 'workAuth.needsSponsorshipFuture'],
    ['Are you willing to relocate?', 'preferences.relocate'],
    ['Are you open to relocation for this role?', 'preferences.relocate'],
    ['Earliest start date', 'preferences.startDate'],
    ['When can you start?', 'preferences.startDate'],
    ['Gender', 'eeo.gender'],
    ['Sex', 'eeo.gender'],
    ['Are you Hispanic/Latino?', 'eeo.hispanicLatino'],
    ['Race/Ethnicity', 'eeo.race'],
    ['Veteran Status', 'eeo.veteran'],
    ['Disability Status', 'eeo.disability'],
    ['How did you hear about us? (e.g. LinkedIn, referral)', 'answers.how_did_you_hear'],
    ['Where did you hear about this job?', 'answers.how_did_you_hear'],
  ])('%s → %s', (label, key) => {
    expect(keyOf(label)).toBe(key);
  });

  it('recognizes authorization + sponsorship in one question but does not answer it', () => {
    expect(findRule(normLabel('Are you authorized to work in the US, or will you require sponsorship?'))).toMatchObject({
      key: null,
    });
  });
});

// 不该被填的题：用一份完整的 profile 跑 matchField，全部应该返回 undefined
describe('RULES: negative examples (nothing gets filled)', () => {
  const profile = testProfile((p) => {
    p.answers = {
      how_did_you_hear: 'LinkedIn',
      // 答案库里就算存了，同意类题和薪资题也不能复用
      'ai policy for application': 'Yes',
      'what are your salary expectations': '$150k',
    };
  });

  it.each<[string, FieldKind]>([
    ['Describe your open source contributions', 'textarea'],
    ['How do you embrace feedback?', 'textarea'],
    ["Do you have a bachelor's degree?", 'combobox'],
    ['Would you like to receive emails about future roles?', 'combobox'],
    ['Will you require relocation assistance?', 'combobox'],
    ['Emergency contact phone', 'text'],
    ["Reference's first name", 'text'],
    ['Phone interview availability', 'text'],
    ['Company website', 'text'],
    ['Describe a GitHub project you are proud of', 'textarea'],
    ['Do you have a LinkedIn profile?', 'combobox'],
    ['Why do you want to leave your current company?', 'textarea'],
    ['What is your top location preference?', 'combobox'],
    ['Location preference', 'text'],
    ['How did you learn Python?', 'textarea'],
    ['Do you have a sponsor at the company?', 'combobox'],
    ['Are you authorized to work in Canada?', 'combobox'],
    ['Will you require sponsorship to work in the UK?', 'combobox'],
    ['Do you need any accommodations for a disability during the interview process?', 'combobox'],
    ['Are you authorized to work in the US, or will you require sponsorship?', 'combobox'],
    ['Have you ever been convicted of a felony?', 'combobox'],
    ['What are your salary expectations?', 'text'],
    ['AI Policy for Application', 'combobox'],
    ['Please read the arbitration agreement below', 'combobox'],
    ['I certify that I am authorized to work in the U.S.', 'checkbox'],
    ['I have read and agree to the privacy notice', 'checkbox'],
    // 类型不兼容：布尔值不进文本框，文字不进 checkbox
    ['Do you require visa sponsorship?', 'text'],
    ['Gender', 'textarea'],
    ['Email', 'checkbox'],
    // 文件框只由 adapter 处理
    ['Resume/CV', 'file'],
  ])('%s (%s)', (label, kind) => {
    expect(matchField({ label, kind }, profile)).toBeUndefined();
  });
});

// 对照 3 个真实的 Greenhouse 页面：从 DOM 读题目（labelFor）→ matchField，每道题的结论逐条写明。
// null = 这道题不该由规则填（交给答案库 / LLM / Review，或由 adapter 专门处理）
const EXPECTED: Record<string, Record<string, string | null>> = {
  anthropic: {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    question_18272538008: null, // (Optional) Personal Preferences
    question_18272539008: 'links.portfolio', // Website
    question_18272540008: null, // open to working in-person 25%
    question_18272541008: 'preferences.startDate', // When is the earliest you would want to start working with us?
    question_18272542008: null, // deadlines or timeline considerations
    question_18272543008: null, // AI Policy for Application（同意类）
    question_18272544008: null, // Why Anthropic?
    question_18272545008: 'workAuth.needsSponsorshipFuture', // Do you require visa sponsorship?
    question_18272546008: 'workAuth.needsSponsorshipFuture', // now or in the future ... sponsorship
    question_18272547008: null, // Additional Information
    question_18272548008: 'links.linkedin',
    question_18272549008: 'preferences.relocate',
    question_18272550008: null, // address ... if you would need to relocate, type "relocating"
    question_18272551008: null, // interviewed at Anthropic before
    question_18273008008: null,
    question_18273009008: null,
    question_18373546008: null, // arbitration（同意类）
    question_18375453008: null, // Agreement to Arbitrate（同意类）
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
  anduril: {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    'school--0': 'education.0.school',
    'degree--0': 'education.0.degree',
    'discipline--0': 'education.0.major',
    'end-month--0': null, // adapter 专门处理
    'end-year--0': null,
    question_12820295007: 'links.linkedin',
    question_12820296007: 'links.portfolio',
    question_12820297007: null, // CLEARANCE ELIGIBILITY（敏感，交给后面）
    question_12820298007: null, // past clearance level
    question_12820299007: 'workAuth.usPerson', // EXPORT CONTROLS（选项不是 Yes/No，挑选项时会放弃）
    question_12820300007: 'workAuth.authorizedUS', // U.S. WORK AUTHORIZATION
    question_12820301007: 'workAuth.needsSponsorshipFuture',
    question_12820302007: 'workAuth.usPerson', // U.S. Person status ... are you eligible
    question_12820303007: null, // HISTORY WITH ANDURIL
    question_12820304007: null, // employed by Anduril before
    question_12820305007: null, // CONFLICT OF INTEREST
    question_12820306007: null, // top location preference
    question_12820307007: null, // 3 months - 2 years of technical work ... start full time in 2027
    question_12820308007: 'answers.how_did_you_hear',
    question_12820309007: null, // If other, please specify
    question_13267361007: 'personal.firstName', // Legal First Name
    question_13267362007: 'personal.lastName', // Legal Last Name
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
  'nuro-embed': {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    'candidate-location': 'personal.location.cityState',
    question_69002855: 'links.linkedin',
    question_69002856: 'links.portfolio',
    question_69002857: 'workAuth.authorizedUS', // authorized to work in the country in which you are applying
    question_69002858: 'workAuth.needsSponsorshipFuture',
    question_69002859: null, // hybrid, 4 days a week in office
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
};

function kindOf(el: Element): FieldKind {
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el.getAttribute('role') === 'combobox') return 'combobox';
  return 'text';
}

describe.each(Object.keys(EXPECTED))('fixtures/greenhouse/%s: label → profile field', (name) => {
  const doc = new DOMParser().parseFromString(readFileSync(`fixtures/greenhouse/${name}.html`, 'utf8'), 'text/html');
  const profile = testProfile();
  const expected = EXPECTED[name] ?? {};

  it.each(Object.entries(expected))('#%s → %s', (id, key) => {
    const el = doc.getElementById(id);
    expect(el, `#${id} in the page`).not.toBeNull();
    if (!el) return;
    const match = matchField({ label: labelFor(el), kind: kindOf(el) }, profile);
    expect(match?.key ?? null).toBe(key);
  });

  it('every question in the API data has an expected result', () => {
    const api = JSON.parse(readFileSync(`fixtures/greenhouse/${name}.questions.json`, 'utf8')) as {
      questions: { fields: { name: string; type: string }[] }[];
    };
    const names = api.questions
      .flatMap((q) => q.fields)
      .filter((f) => f.type !== 'input_file' && !f.name.endsWith('_text'))
      .map((f) => f.name);
    expect(names.filter((n) => !(n in expected))).toEqual([]);
  });
});
