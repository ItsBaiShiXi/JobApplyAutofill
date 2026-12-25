import { describe, expect, it } from 'vitest';
import type { FieldKind } from '@/lib/adapters/types';
import { matchField } from '@/lib/mapping/fieldMatcher';
import { answerKey, findRule, normLabel } from '@/lib/mapping/rules';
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

describe('answerKey (the saved-answer key)', () => {
  it('is the normalized question, plus the description when there is one', () => {
    expect(answerKey('Q1. Why robots? (optional)')).toBe('why robots');
    expect(answerKey('CONFLICT OF INTEREST', ' Have you worked for the  U.S. government? ')).toBe(
      'conflict of interest have you worked for the u s government',
    );
    expect(answerKey('Why robots?', '')).toBe('why robots');
    expect(answerKey('?', 'A description alone is not a question')).toBe('');
  });

  it('cuts the label and the description at the message limits first, so saving and matching agree', () => {
    expect(answerKey('a'.repeat(2500))).toBe('a'.repeat(2000));
    expect(answerKey('Q', 'b'.repeat(5000))).toBe(`q ${'b'.repeat(4000)}`);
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
    ['What university did you attend?', 'education.0.school'],
    [
      'Which university are you currently attending or did you last attend? Please select "Other - School Not Listed" if your university is not listed.',
      'education.0.school',
    ],
    ['Degree', 'education.0.degree'],
    ['Highest Degree Obtained', 'education.0.degree'],
    ['Discipline', 'education.0.major'],
    ['Field of Study', 'education.0.major'],
    ['What was your major field of study?', 'education.0.major'],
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
    [
      'If you are offered employment by Adobe, can you provide documentation establishing your identity and right to work in the country where this position will be based?',
      'workAuth.authorizedUS',
    ],
    ['U.S. WORK AUTHORIZATION', 'workAuth.authorizedUS'],
    ['Are you authorized to work in the U.S. without the need for visa sponsorship?', 'workAuth.authorizedWithoutSponsorship'],
    ['Do you currently require sponsorship?', 'workAuth.needsSponsorshipNow'],
    ['Will you now or in the future require sponsorship?', 'workAuth.needsSponsorshipFuture'],
    ['Do you require visa sponsorship?', 'workAuth.needsSponsorshipFuture'],
    ['Will you require us to sponsor your visa?', 'workAuth.needsSponsorshipFuture'],
    // Notion 在 Ashby 上的写法
    [
      'Will you now or in the future require Notion to sponsor an immigration case in order to employ you?',
      'workAuth.needsSponsorshipFuture',
    ],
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
    ['How did you hear about us? (e.g. LinkedIn, referral)', 'preferences.howDidYouHear'],
    ['Where did you hear about this job?', 'preferences.howDidYouHear'],
    ['Please tell us how you heard about this opportunity.', 'preferences.howDidYouHear'],
    ['How did you find out about Skydio?', 'preferences.howDidYouHear'],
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
      // 答案库里就算存了，同意类题和薪资题也不能复用
      'ai policy for application': 'Yes',
      'what are your salary expectations': '$150k',
    };
  });

  it.each<[string, FieldKind]>([
    ['Describe your open source contributions', 'textarea'],
    ['Which university are you currently attending?', 'combobox'],
    ['What did you like most about your university?', 'textarea'],
    ['What was your favorite class in your major?', 'textarea'],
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
    ['How did you learn about distributed systems?', 'textarea'],
    ['Do you have a sponsor at the company?', 'combobox'],
    ['Are you authorized to work in Canada?', 'combobox'],
    ['Do you have the right to work in the UK?', 'combobox'],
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

// 对照真实 Greenhouse 页面的逐题结论在 tests/greenhouse.test.ts（经过 adapter 的 collectFields）
