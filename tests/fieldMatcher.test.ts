import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  agreeMatch,
  checkedFor,
  chooseOptionIndex,
  dateFor,
  datePartsFor,
  matchField,
  parseDate,
  textDateParts,
  textFor,
  type FieldMatch,
} from '@/lib/mapping/fieldMatcher';
import { degreeAlternatives, nationalPhone, profileValue, raceAlternatives } from '@/lib/mapping/profileValue';
import { normLabel } from '@/lib/mapping/rules';
import { otherSensitiveCategory, sensitiveCategory } from '@/lib/mapping/sensitive';
import { testProfile } from './testProfile';

type ApiQuestion = { fields: { name: string; values: { label: string }[] }[] };

/** fixture 旁边 .questions.json 里某道题的选项（真实写法） */
function optionsOf(fixture: string, fieldName: string): string[] {
  const data = JSON.parse(readFileSync(`fixtures/greenhouse/${fixture}.questions.json`, 'utf8')) as {
    questions: ApiQuestion[];
    compliance?: { questions: ApiQuestion[] }[];
  };
  const all = [...data.questions, ...(data.compliance ?? []).flatMap((c) => c.questions)];
  const field = all.flatMap((q) => q.fields).find((f) => f.name === fieldName);
  if (!field) throw new Error(`no field ${fieldName} in ${fixture}`);
  return field.values.map((v) => v.label);
}

const must = (m: FieldMatch | undefined): FieldMatch => {
  expect(m).toBeDefined();
  return m as FieldMatch;
};

/** 匹配 + 在给定选项里挑一个，返回选中的文字 */
function answer(label: string, options: string[], profile = testProfile()): string | undefined {
  const match = matchField({ label, kind: 'combobox' }, profile);
  if (!match) return undefined;
  const i = chooseOptionIndex(match, options);
  return i === undefined ? undefined : options[i];
}

describe('sensitiveCategory', () => {
  it.each([
    ['do you require visa sponsorship', 'work_auth'],
    ['are you a u s citizen', 'work_auth'],
    ['veteran status', 'eeo'],
    ['what are your pronouns', 'eeo'],
    ['i consider myself a member of the lgbtq community', 'eeo'],
    ['have you ever been convicted of a felony', 'background'],
    ['what are your salary expectations', 'salary'],
    ['please read the arbitration agreement below', 'consent'],
    ['ai policy for application', 'consent'],
    // 同意类优先：“我保证我有工作授权”也是要本人确认的声明
    ['i certify that i am authorized to work in the u s', 'consent'],
    // 真实页面上漏过的写法（Generic 冒烟测试）
    ['if offered a position with crazy maple studio would you be legally eligible to begin employment immediately', 'work_auth'],
    ['do you have the right to work in the uk', 'work_auth'],
    [
      'by providing your phone number you agree to receive informational text messages from lava lava will send updates about your application via sms message data rates may apply reply stop to opt out at any time',
      'consent',
    ],
    ['opt in to sms updates', 'consent'],
    ['i confirm that the information i provided is accurate', 'consent'],
    ['i hereby certify that the above is true', 'consent'],
    ['please review our privacy statement', 'consent'],
    ['sign up for job alerts', 'consent'],
    ['would you like to join our talent community', 'consent'],
    // Workday 的条款勾选框（Adobe），声明写在上面
    ['check this box to confirm the statement above', 'consent'],
  ])('%s → %s', (label, category) => {
    expect(sensitiveCategory(label)).toBe(category);
  });

  it('leaves ordinary questions alone', () => {
    expect(sensitiveCategory('why anthropic')).toBeUndefined();
    expect(sensitiveCategory('linkedin profile')).toBeUndefined();
  });

  // 同意类题再看一眼还碰到什么：碰到了就不自动同意（consent.ts）
  it.each([
    ['i certify that i am authorized to work in the u s', 'work_auth'],
    ['i confirm i will not require visa sponsorship', 'work_auth'],
    ['i acknowledge the salary range for this role', 'salary'],
    ['i consent to sharing my gender and race', 'eeo'],
    ['i consent to a background check', 'background'],
    ['i have read and agree to the privacy policy', undefined],
    ['ai policy for application', undefined],
  ])('other sensitive topic in %s → %s', (label, category) => {
    expect(otherSensitiveCategory(label)).toBe(category);
  });
});

describe('agreeing to a consent question', () => {
  it('works on choices, not on text boxes, files or multi-selects', () => {
    for (const kind of ['checkbox', 'radio', 'select', 'combobox'] as const) {
      expect(agreeMatch({ kind })).toEqual({ key: 'consent:agree', value: { type: 'agree' }, source: 'consent', mode: 'strict' });
    }
    for (const kind of ['text', 'textarea', 'file', 'date'] as const) expect(agreeMatch({ kind })).toBeUndefined();
    expect(agreeMatch({ kind: 'select', multiple: true })).toBeUndefined();
    expect(agreeMatch({ kind: 'checkbox', multiple: true })).toBeUndefined();
  });

  it('picks the one option that means “I agree”, ticks the box, never types', () => {
    const match = agreeMatch({ kind: 'select' });
    if (!match) throw new Error('no match');
    expect(chooseOptionIndex(match, ['Select...', 'No', 'Yes'])).toBe(2);
    expect(chooseOptionIndex(match, ['I understand and agree to the terms of the Agreement to Arbitrate set forth above.'])).toBe(0);
    expect(chooseOptionIndex(match, ['I certify', 'I agree'])).toBeUndefined();
    expect(chooseOptionIndex(match, ['No'])).toBeUndefined();
    expect(checkedFor(match)).toBe(true);
    expect(textFor(match)).toBeUndefined();
  });
});

describe('profileValue', () => {
  it('the Nth job and school (Workday blocks): each part of that entry, or nothing when there is no such entry', () => {
    const p = testProfile((input) => {
      input.experience = [
        { company: 'Difference Engines', title: 'Engineer', location: 'London', start: '2025-10', current: true, bullets: ['Built the mill', 'Wrote a program'] },
        { company: 'Analytical Engines', title: 'Intern', start: '2025-06', end: '2025-09' },
      ];
      input.education = [...(input.education ?? []), { school: 'Example University 2', degree: 'Master of Science', major: 'Robotics', start: '2026-09', end: '2027-06' }];
    });
    expect(profileValue(p, 'experience.0.company')).toEqual({ type: 'text', text: 'Difference Engines' });
    expect(profileValue(p, 'experience.1.title')).toEqual({ type: 'text', text: 'Intern' });
    expect(profileValue(p, 'experience.0.location')).toEqual({ type: 'text', text: 'London' });
    expect(profileValue(p, 'experience.1.location')).toBeUndefined();
    expect(profileValue(p, 'experience.0.current')).toEqual({ type: 'bool', value: true });
    expect(profileValue(p, 'experience.1.current')).toEqual({ type: 'bool', value: false });
    expect(profileValue(p, 'experience.0.start')).toEqual({ type: 'month', ym: '2025-10' });
    expect(profileValue(p, 'experience.0.end')).toBeUndefined(); // 在职
    expect(profileValue(p, 'experience.1.end')).toEqual({ type: 'month', ym: '2025-09' });
    expect(profileValue(p, 'experience.0.description')).toEqual({ type: 'text', text: 'Built the mill\nWrote a program' });
    expect(profileValue(p, 'experience.1.description')).toBeUndefined();
    expect(profileValue(p, 'experience.2.title')).toBeUndefined();
    expect(profileValue(p, 'education.1.school')).toMatchObject({ type: 'text', text: 'Example University 2', exact: true });
    expect(profileValue(p, 'education.1.degree')).toMatchObject({ text: 'Master of Science', alternatives: expect.arrayContaining(['Masters']) });
    expect(profileValue(p, 'education.1.start')).toEqual({ type: 'month', ym: '2026-09' });
    expect(profileValue(p, 'education.0.start')).toBeUndefined();
    expect(profileValue(p, 'education.1.end')).toEqual({ type: 'month', ym: '2027-06' });
    expect(profileValue(p, 'education.1.endYear')).toEqual({ type: 'text', text: '2027' });
    expect(profileValue(p, 'education.2.school')).toBeUndefined();
  });

  it('drops the country code from a phone only when it can tell where the code ends', () => {
    expect(nationalPhone('+1 415 555 0100')).toBe('415 555 0100');
    expect(nationalPhone('+1-415-555-0100')).toBe('415-555-0100');
    expect(nationalPhone('+1 (415) 555-0100')).toBe('(415) 555-0100');
    expect(nationalPhone('+44 20 7946 0958')).toBe('20 7946 0958');
    expect(nationalPhone('+14155550100')).toBe('4155550100');
    expect(nationalPhone('+1(415)555-0100')).toBe('4155550100');
    expect(nationalPhone(' (415) 555-0100 ')).toBe('(415) 555-0100');
    expect(nationalPhone('+442079460958')).toBeUndefined(); // 区号 44 还是 442？分不清，不填
    expect(nationalPhone('+1 ')).toBeUndefined();
    expect(nationalPhone('')).toBeUndefined();
    const p = testProfile();
    expect(profileValue(p, 'personal.phone')).toEqual({ type: 'text', text: '+1 415 555 0100' });
    expect(profileValue(p, 'personal.phoneNational')).toEqual({ type: 'text', text: '415 555 0100' });
    p.personal.phone = '+442079460958';
    expect(profileValue(p, 'personal.phoneNational')).toBeUndefined();
  });

  it('derives full name, "City, State" and graduation year', () => {
    const p = testProfile();
    expect(profileValue(p, 'personal.fullName')).toEqual({ type: 'text', text: 'Ada Lovelace' });
    expect(profileValue(p, 'personal.location.cityState')).toMatchObject({ text: 'San Francisco, CA' });
    expect(profileValue(p, 'education.0.endYear')).toEqual({ type: 'text', text: '2026' });
    expect(profileValue(p, 'education.0.end')).toEqual({ type: 'month', ym: '2026-05' });
    expect(profileValue(p, 'education.0.endMonth')).toEqual({ type: 'text', text: 'May', alternatives: ['05', '5', 'May'] });
  });

  it('start month and year come from the optional start date', () => {
    expect(profileValue(testProfile(), 'education.0.startYear')).toBeUndefined();
    expect(profileValue(testProfile(), 'education.0.startMonth')).toBeUndefined();
    const p = testProfile((x) => {
      if (x.education?.[0]) x.education[0].start = '2022-09';
    });
    expect(profileValue(p, 'education.0.startYear')).toEqual({ type: 'text', text: '2022' });
    expect(profileValue(p, 'education.0.startMonth')).toMatchObject({ text: 'September', alternatives: ['09', '9', 'Sep'] });
  });

  it('"City, State" also comes spelled out, the way Greenhouse\'s city search writes it', () => {
    expect(profileValue(testProfile(), 'personal.location.cityState')).toEqual({
      type: 'text',
      text: 'San Francisco, CA',
      alternatives: [
        'San Francisco, California, United States',
        'San Francisco, California',
        'San Francisco, CA, United States',
        'San Francisco, CA, USA', // Lever 的地点联想
      ],
      exact: true,
    });
    const toronto = testProfile((x) => {
      if (x.personal) x.personal.location = { city: 'Toronto', state: 'ON', country: 'Canada', zip: '' };
    });
    expect(profileValue(toronto, 'personal.location.cityState')).toMatchObject({
      text: 'Toronto, ON',
      alternatives: ['Toronto, ON, Canada'],
    });
  });

  it('school: exact match only', () => {
    const m = must(matchField({ label: 'School', kind: 'combobox', profileKey: 'education.0.school' }, testProfile()));
    expect(m.mode).toBe('strict');
    expect(chooseOptionIndex(m, ['Berkeley College', 'University of California - Berkeley'])).toBe(1);
    expect(chooseOptionIndex(m, ['University of California, Berkeley Extension'])).toBeUndefined();
  });

  it('school also comes with " - " for searching: Greenhouse finds nothing for the comma form', () => {
    expect(profileValue(testProfile(), 'education.0.school')).toEqual({
      type: 'text',
      text: 'University of California, Berkeley',
      alternatives: ['University of California - Berkeley'],
      exact: true,
    });
    const mit = testProfile((x) => {
      if (x.education?.[0]) x.education[0].school = 'Massachusetts Institute of Technology';
    });
    expect(profileValue(mit, 'education.0.school')).toEqual({
      type: 'text',
      text: 'Massachusetts Institute of Technology',
      exact: true,
    });
  });

  it('gender: Female also picks "Woman", but "Female" when both are there', () => {
    expect(answer('Gender Identity', ['Man', 'Woman', 'Non-binary or third gender', "I don't wish to answer"])).toBe('Woman');
    expect(answer('Gender', ['Male', 'Female', 'Woman'])).toBe('Female');
    const male = testProfile((x) => {
      if (x.eeo) x.eeo.gender = 'Male';
    });
    expect(answer('Gender Identity', ['Man', 'Woman', 'Transgender man'], male)).toBe('Man');
  });

  it('"currently located in the US" is answered from the profile country', () => {
    expect(answer('Are you currently located in the US?', ['Yes', 'No'])).toBe('Yes');
    const toronto = testProfile((x) => {
      if (x.personal) x.personal.location = { city: 'Toronto', state: 'ON', country: 'Canada', zip: '' };
    });
    expect(answer('Are you currently located in the US?', ['Yes', 'No'], toronto)).toBe('No');
    expect(answer('Do you currently reside in the United States?', ['Yes', 'No'], toronto)).toBe('No');
    // 问的是别的地方或者更宽的范围：不答
    expect(answer('Are you currently located in the US or Canada?', ['Yes', 'No'])).toBeUndefined();
    expect(answer('Are you currently located in the San Francisco Bay Area?', ['Yes', 'No'])).toBeUndefined();
  });

  it('picks the city from real Greenhouse search results, not South San Francisco', () => {
    const m = must(matchField({ label: 'Location (City)', kind: 'combobox', profileKey: 'personal.location.cityState' }, testProfile()));
    const results = [
      'San Francisco, California, United States',
      'South San Francisco, California, United States',
      'Aguacaliente o San Francisco, Cartago, Costa Rica',
    ];
    expect(chooseOptionIndex(m, results)).toBe(0);
    expect(chooseOptionIndex(m, results.slice(1))).toBeUndefined();
  });

  it('preferred name falls back to the first name', () => {
    expect(profileValue(testProfile(), 'personal.preferredName')).toEqual({ type: 'text', text: 'Ada' });
    const p = testProfile((x) => {
      x.personal.preferredName = 'Countess';
    });
    expect(profileValue(p, 'personal.preferredName')).toEqual({ type: 'text', text: 'Countess' });
  });

  it('empty and unknown values give nothing', () => {
    const p = testProfile((x) => {
      if (x.links) x.links.github = '';
      x.preferences = { relocate: null };
    });
    expect(profileValue(p, 'links.github')).toBeUndefined();
    expect(profileValue(p, 'preferences.relocate')).toBeUndefined();
    expect(profileValue(p, 'preferences.howDidYouHear')).toBeUndefined(); // 空列表
  });

  it('current company only comes from a current job, not a past internship', () => {
    expect(profileValue(testProfile(), 'experience.current.company')).toBeUndefined();
    const working = testProfile((x) => {
      x.experience = [{ company: 'Babbage Labs', title: 'Engineer', start: '2026-06', current: true }];
    });
    expect(profileValue(working, 'experience.current.company')).toMatchObject({ text: 'Babbage Labs' });
  });

  it('U.S. person: yes for a citizen, unknown otherwise (could be a green card holder)', () => {
    expect(profileValue(testProfile(), 'workAuth.usPerson')).toEqual({ type: 'bool', value: true });
    const nonCitizen = testProfile((x) => {
      x.workAuth = { usCitizen: false, authorizedUS: true, needsSponsorshipNow: false, needsSponsorshipFuture: false };
    });
    expect(profileValue(nonCitizen, 'workAuth.usPerson')).toBeUndefined();
  });

  it('authorized without sponsorship', () => {
    const withAuth = (authorizedUS: boolean, needsSponsorshipNow: boolean, needsSponsorshipFuture: boolean) =>
      profileValue(
        testProfile((x) => {
          x.workAuth = { usCitizen: false, authorizedUS, needsSponsorshipNow, needsSponsorshipFuture };
        }),
        'workAuth.authorizedWithoutSponsorship',
      );
    expect(withAuth(true, false, false)).toEqual({ type: 'bool', value: true });
    expect(withAuth(false, true, true)).toEqual({ type: 'bool', value: false });
    expect(withAuth(true, false, true)).toBeUndefined(); // OPT：现在可以工作，将来需要 sponsorship
  });

  it('race and Hispanic asked in one question (Lever): Hispanic first, else race, unknown Hispanic gives nothing', () => {
    // Lever 的真实选项
    const options = [
      'Select ...',
      'Hispanic or Latino',
      'White (Not Hispanic or Latino)',
      'Black or African American (Not Hispanic or Latino)',
      'Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino)',
      'Asian (Not Hispanic or Latino)',
      'American Indian or Alaska Native (Not Hispanic or Latino)',
      'Two or More Races (Not Hispanic or Latino)',
      'Decline to self-identify',
    ];
    const pick = (hispanicLatino: string, race: string) => {
      const p = testProfile((x) => {
        x.eeo = { gender: 'Female', hispanicLatino, race, veteran: '', disability: '' };
      });
      const m = matchField({ label: 'Race', kind: 'select', profileKey: 'eeo.raceEthnicity' }, p);
      const i = m ? chooseOptionIndex(m, options) : undefined;
      return i === undefined ? undefined : options[i];
    };
    expect(pick('No', 'Asian')).toBe('Asian (Not Hispanic or Latino)');
    expect(pick('No', 'White')).toBe('White (Not Hispanic or Latino)');
    expect(pick('Yes', 'White')).toBe('Hispanic or Latino');
    expect(pick('Hispanic or Latino', '')).toBe('Hispanic or Latino');
    expect(pick('Not Hispanic or Latino', 'Two or More Races')).toBe('Two or More Races (Not Hispanic or Latino)');
    // Hispanic 没填 / 拒答：挑带 "(Not Hispanic or Latino)" 的就是替我答了
    expect(pick('', 'Asian')).toBeUndefined();
    expect(pick('Decline to self-identify', 'Asian')).toBeUndefined();
    expect(pick('', 'Decline to self-identify')).toBe('Decline to self-identify');
    expect(pick('I don\'t wish to answer', 'Decline to self-identify')).toBe('Decline to self-identify');
    expect(pick('No', '')).toBeUndefined();
  });

  it('race: a specific group also tries its broader categories, never the other way', () => {
    const pick = (race: string, options: string[]) => {
      const p = testProfile((x) => {
        x.eeo = { gender: '', hispanicLatino: 'No', race, veteran: '', disability: '' };
      });
      const m = matchField({ label: 'Race', kind: 'select' }, p);
      const i = m ? chooseOptionIndex(m, options) : undefined;
      return i === undefined ? undefined : options[i];
    };
    const split = ['East Asian', 'South Asian', 'Southeast Asian', 'White', 'Decline to self-identify'];
    const listed = ['Chinese', 'Japanese', 'Korean', 'Asian Indian', 'Other Asian', 'White'];
    const plain = ['American Indian or Alaska Native', 'Asian', 'Black or African American', 'White', 'Two or More Races'];

    expect(pick('Chinese', listed)).toBe('Chinese');
    expect(pick('Chinese', split)).toBe('East Asian');
    expect(pick('Chinese', plain)).toBe('Asian');
    expect(pick('East Asian', plain)).toBe('Asian');
    expect(pick('Vietnamese', split)).toBe('Southeast Asian');
    expect(pick('Indian', split)).toBe('South Asian');
    // "Asian" 在分得更细的选项里有歧义：不猜是哪一种
    expect(pick('Asian', split)).toBeUndefined();
    // 整个值精确比较："American Indian" 不会被当成 "Indian" 推到 Asian
    expect(raceAlternatives('American Indian')).toEqual([]);
    expect(raceAlternatives('Chinese')).toEqual(['East Asian', 'Asian']);
  });

  it('veteran: "not a veteran" also answers "not a protected veteran", and only matches exactly', () => {
    const pick = (veteran: string, options: string[]) => {
      const p = testProfile((x) => {
        x.eeo = { gender: '', hispanicLatino: '', race: '', veteran, disability: '' };
      });
      const m = matchField({ label: 'Veteran status', kind: 'select' }, p);
      const i = m ? chooseOptionIndex(m, options) : undefined;
      return i === undefined ? undefined : options[i];
    };
    const plain = ['I am a veteran', 'I am not a veteran', 'Decline to self-identify'];
    const protectedOnly = ['I am a protected veteran', 'I am not a protected veteran', "I don't wish to answer"];
    // 宽松匹配下 "I am not a veteran" 的每个词都在第二项里，会选反
    const tricky = ['I am a protected veteran', 'I am a veteran, but not a protected veteran', 'Decline'];

    expect(pick('I am not a veteran', plain)).toBe('I am not a veteran');
    expect(pick('I am not a veteran', protectedOnly)).toBe('I am not a protected veteran');
    expect(pick('Not a veteran', plain)).toBe('I am not a veteran');
    expect(pick('I am not a veteran', tricky)).toBeUndefined();
    // 反过来不推：不是受保护的退伍军人，可能仍是退伍军人
    expect(pick('I am not a protected veteran', plain)).toBeUndefined();
    expect(pick('I am not a protected veteran', protectedOnly)).toBe('I am not a protected veteran');
  });

  it('degree alternatives', () => {
    expect(degreeAlternatives('Bachelor of Science')[0]).toBe("Bachelor's Degree");
    expect(degreeAlternatives('B.S.')[0]).toBe("Bachelor's Degree");
    expect(degreeAlternatives('M.S. in Robotics')[0]).toBe("Master's Degree");
    expect(degreeAlternatives('MBA')[0]).toBe('MBA');
    expect(degreeAlternatives('Ph.D.')[0]).toBe('Doctorate');
    expect(degreeAlternatives('Certificate')).toEqual([]);
  });
});

describe('matchField', () => {
  it('rules win and carry the sensitive category', () => {
    const m = must(matchField({ label: 'Do you require visa sponsorship?', kind: 'combobox' }, testProfile()));
    expect(m).toMatchObject({ key: 'workAuth.needsSponsorshipFuture', source: 'rule', mode: 'loose', sensitive: 'work_auth' });
    expect(m.value).toEqual({ type: 'bool', value: false });
  });

  it('reuses an answer I confirmed before, by normalized question text', () => {
    const p = testProfile((x) => {
      x.answers = { 'have you ever interviewed at anthropic before': 'No' };
    });
    const m = must(matchField({ label: 'Have you ever interviewed at Anthropic before?*', kind: 'combobox' }, p));
    expect(m).toMatchObject({ key: 'answers:have you ever interviewed at anthropic before', source: 'answers', mode: 'loose' });
    expect(chooseOptionIndex(m, ['Yes', 'No'])).toBe(1);
  });

  it('a question whose real text is in its description is reused only with the same description', () => {
    const oversight = 'Have you worked for the US government with oversight of our business?';
    const p = testProfile((x) => {
      x.answers = {
        'conflict of interest have you worked for the us government with oversight of our business': 'No',
        'have you ever interviewed here before': 'No',
      };
    });
    const header = { label: 'CONFLICT OF INTEREST', kind: 'combobox' } as const;
    expect(must(matchField({ ...header, description: oversight }, p))).toMatchObject({
      key: 'answers:conflict of interest have you worked for the us government with oversight of our business',
      source: 'answers',
    });
    // 同样的标题问的是别的事、只有标题：都不用
    expect(matchField({ ...header, description: 'Do any of your relatives work here?' }, p)).toBeUndefined();
    expect(matchField(header, p)).toBeUndefined();
    // 存的时候没有说明，现在有：不算同一道题
    expect(matchField({ label: 'Have you ever interviewed here before?', kind: 'combobox', description: 'Count internships.' }, p)).toBeUndefined();
    expect(matchField({ label: 'Have you ever interviewed here before?', kind: 'combobox' }, p)?.source).toBe('answers');
  });

  it('a sensitive answer from the library only matches options exactly', () => {
    const p = testProfile((x) => {
      x.answers = { 'what are your pronouns': 'she her' };
    });
    const m = must(matchField({ label: 'What are your pronouns?', kind: 'select' }, p));
    expect(m).toMatchObject({ source: 'answers', mode: 'strict', sensitive: 'eeo' });
    expect(chooseOptionIndex(m, ['He/him', 'She/her', 'They/them'])).toBe(1);
    expect(chooseOptionIndex(m, ['He/him', 'She/her/hers', 'They/them'])).toBeUndefined();
  });

  it('falls back to the library when the rule has no value', () => {
    const p = testProfile((x) => {
      x.preferences = { relocate: null };
      x.answers = { 'are you open to relocation for this role': 'Yes' };
    });
    const m = must(matchField({ label: 'Are you open to relocation for this role?', kind: 'combobox' }, p));
    expect(m.source).toBe('answers');
    expect(matchField({ label: 'Are you willing to relocate?', kind: 'combobox' }, p)).toBeUndefined();
  });

  it('a single checkbox gets checked from a boolean', () => {
    const m = must(matchField({ label: 'I am legally authorized to work in the United States', kind: 'checkbox' }, testProfile()));
    expect(checkedFor(m)).toBe(true);
  });

  it('a field the adapter recognized wins over the label', () => {
    const m = must(matchField({ label: 'End date month', kind: 'combobox', profileKey: 'education.0.endMonth' }, testProfile()));
    expect(m).toMatchObject({ key: 'education.0.endMonth', source: 'adapter' });
    expect(chooseOptionIndex(m, ['April', 'May', 'June'])).toBe(1);
  });

  it('a recognized field with no profile value stays empty instead of trying other rules', () => {
    const p = testProfile((x) => {
      x.links = { linkedin: '', github: '', portfolio: '' };
    });
    expect(matchField({ label: 'LinkedIn Profile', kind: 'text', profileKey: 'links.linkedin' }, p)).toBeUndefined();
  });

  it('uses the autocomplete token when the label says nothing', () => {
    const m = must(matchField({ label: 'Given', kind: 'text', autocomplete: 'given-name' }, testProfile()));
    expect(m).toMatchObject({ key: 'personal.firstName', source: 'autocomplete' });
    expect(matchField({ label: '', kind: 'text', autocomplete: 'email' }, testProfile())?.key).toBe('personal.email');
  });

  it('gives up when autocomplete and the label disagree', () => {
    expect(matchField({ label: 'Preferred Name', kind: 'text', autocomplete: 'given-name' }, testProfile())).toBeUndefined();
    expect(matchField({ label: 'Website', kind: 'text', autocomplete: 'email' }, testProfile())).toBeUndefined();
    // 拿不准就是拿不准，答案库里有这道题也不用
    const withAnswer = testProfile((p) => {
      p.answers = { 'preferred name': 'Addy' };
    });
    expect(matchField({ label: 'Preferred Name', kind: 'text', autocomplete: 'given-name' }, withAnswer)).toBeUndefined();
  });

  it('a field recognized by autocomplete with no profile value stays empty, like an adapter key', () => {
    const p = testProfile((x) => {
      x.personal = { ...x.personal, location: { ...x.personal.location, zip: '' } };
      x.answers = { zip: '94110' };
    });
    expect(matchField({ label: 'Zip', kind: 'text', autocomplete: 'postal-code' }, p)).toBeUndefined();
  });

  it('ignores autocomplete tokens with no clear meaning', () => {
    // "country" 是国家代码，"url" 不知道是哪个链接：退回按题目文字匹配
    expect(matchField({ label: 'Country', kind: 'select', autocomplete: 'country' }, testProfile())?.source).toBe('rule');
    expect(matchField({ label: 'Blog', kind: 'text', autocomplete: 'url' }, testProfile())).toBeUndefined();
  });

  it('labels and autocomplete tokens that are Object.prototype names are not looked up on the prototype', () => {
    expect(matchField({ label: 'Constructor', kind: 'text' }, testProfile())).toBeUndefined();
    expect(matchField({ label: 'toString', kind: 'text', autocomplete: 'constructor' }, testProfile())).toBeUndefined();
  });

  it('never fills a multi-select, even one the rules recognize', () => {
    expect(matchField({ label: 'Race or Ethnicity (optional)', kind: 'combobox', multiple: true }, testProfile())).toBeUndefined();
    expect(matchField({ label: 'Gender', kind: 'combobox', multiple: true, profileKey: 'eeo.gender' }, testProfile())).toBeUndefined();
  });

  it('consent and salary stay unmatched even with an adapter key or autocomplete', () => {
    expect(matchField({ label: 'I consent to the privacy notice', kind: 'checkbox', profileKey: 'workAuth.usCitizen' }, testProfile())).toBeUndefined();
    expect(matchField({ label: 'Desired salary', kind: 'text', autocomplete: 'organization' }, testProfile())).toBeUndefined();
  });
});

// 我的 how did you hear 顺序（2026-12-19）：公司官网 → LinkedIn → Indeed → job board → Other
const MY_SOURCES = ['Company website', 'LinkedIn', 'Indeed', 'Job board', 'Other'];

describe('how did you hear: sources in my order', () => {
  const p = testProfile((x) => {
    x.preferences = { ...x.preferences, howDidYouHear: MY_SOURCES };
  });
  const pick = (options: string[]) => {
    const m = matchField({ label: 'How did you hear about us?', kind: 'select' }, p);
    const i = m ? chooseOptionIndex(m, options) : undefined;
    return i === undefined ? undefined : options[i];
  };

  it.each<[string[], string | undefined]>([
    [['Glassdoor', 'Company Careers Page', 'LinkedIn', 'Other'], 'Company Careers Page'],
    [['LinkedIn', 'Acme Career Page'], 'Acme Career Page'],
    [['LinkedIn', 'Careers Site'], 'Careers Site'],
    [['LinkedIn', 'Career site (acme.com)'], 'Career site (acme.com)'],
    [['Glassdoor', 'Indeed', 'LinkedIn', 'Other'], 'LinkedIn'],
    [['Glassdoor', 'Indeed', 'Employee Referral', 'Other'], 'Indeed'],
    [['Glassdoor', 'Online Job Board', 'Employee Referral', 'Other'], 'Online Job Board'],
    [['Glassdoor', 'Job Boards', 'Other'], 'Job Boards'],
    [['Glassdoor', 'Employee Referral', 'Other (please specify)'], 'Other (please specify)'],
    // "Career Fair" 不是公司官网
    [['Career Fair', 'LinkedIn'], 'LinkedIn'],
    // 一个都对不上、也没有 Other：不填，不会随便选第一项
    [['Employee Referral', 'Career Fair', 'Glassdoor'], undefined],
  ])('%j → %s', (options, wanted) => {
    expect(pick(options)).toBe(wanted);
  });

  it('a source without known spellings is matched as written', () => {
    const glassdoor = testProfile((x) => {
      x.preferences = { ...x.preferences, howDidYouHear: ['Company website', 'Glassdoor', 'Other'] };
    });
    const m = matchField({ label: 'How did you hear about us?', kind: 'select' }, glassdoor);
    const options = ['LinkedIn', 'Glassdoor', 'Other'];
    expect(m && options[chooseOptionIndex(m, options) ?? -1]).toBe('Glassdoor');
  });

  it('any spelling of the company website finds the others ("Careers page" finds "Company Website")', () => {
    const careers = testProfile((x) => {
      x.preferences = { ...x.preferences, howDidYouHear: ['Careers page'] };
    });
    const m = matchField({ label: 'How did you hear about us?', kind: 'select' }, careers);
    // 只写 "Website" 在这里有歧义，要靠 "Company website" 这种写法
    const options = ['LinkedIn', 'Company Website', 'Personal Website'];
    expect(m && options[chooseOptionIndex(m, options) ?? -1]).toBe('Company Website');
  });

  it('a text question gets the first source', () => {
    const m = matchField({ label: 'How did you hear about this job?', kind: 'text' }, p);
    expect(m && textFor(m)).toBe('Company website');
  });

  it('no sources, no answer', () => {
    const empty = testProfile((x) => {
      x.preferences = { ...x.preferences, howDidYouHear: [] };
    });
    expect(matchField({ label: 'How did you hear about us?', kind: 'select' }, empty)).toBeUndefined();
  });
});

describe('choosing among real Greenhouse options', () => {
  it('sponsorship: No', () => {
    expect(answer('Do you require visa sponsorship?', optionsOf('anthropic', 'question_18272545008'))).toBe('No');
  });

  it('U.S. Person status (Yes / No): Yes for a citizen', () => {
    const label =
      'U.S. Person status and/or U.S. clearance eligibility is required for this role due to access requirements for U.S. export-controlled information/facilities and/or depending on program, are you eligible to meet this requirement?';
    expect(answer(label, optionsOf('anduril', 'question_12820302007'))).toBe('Yes');
  });

  it('EXPORT CONTROLS: options are not Yes / No, so nothing is picked', () => {
    const label = 'EXPORT CONTROLS - This position requires access to information and technology that is subject to U.S. export controls.';
    expect(answer(label, optionsOf('anduril', 'question_12820299007'))).toBeUndefined();
  });

  it('how did you hear: LinkedIn', () => {
    expect(answer('How did you hear about Anduril?', optionsOf('anduril', 'question_12820308007'))).toBe('LinkedIn');
  });

  it('how did you hear, in my order: the company website first ("Anduril Website")', () => {
    const p = testProfile((x) => {
      x.preferences = { ...x.preferences, howDidYouHear: MY_SOURCES };
    });
    const m = matchField({ label: 'How did you hear about Anduril?', kind: 'combobox' }, p);
    const options = optionsOf('anduril', 'question_12820308007');
    const i = m ? chooseOptionIndex(m, options) : undefined;
    expect(i === undefined ? undefined : options[i]).toBe('Anduril Website');
  });

  it('EEO answers', () => {
    expect(answer('Gender', optionsOf('anthropic', 'gender'))).toBe('Female');
    expect(answer('Race', optionsOf('anthropic', 'race'))).toBe('Asian');
    expect(answer('Veteran Status', optionsOf('anthropic', 'veteran_status'))).toBe('I am not a protected veteran');
  });

  it('degree: "Bachelor of Science" picks "Bachelor\'s Degree"', () => {
    expect(answer('Degree', ['Select...', "Associate's Degree", "Bachelor's Degree", "Master's Degree", 'Doctorate'])).toBe(
      "Bachelor's Degree",
    );
  });

  it('degree on Workday (Adobe): "Bachelors" / "Masters"', () => {
    const workday = ['High School', 'Associates', 'Bachelors', 'Masters', 'Doctorate'];
    expect(answer('Degree', workday)).toBe('Bachelors');
    const ms = testProfile((p) => {
      p.education = [{ school: 'Example University 2', degree: 'M.S.', major: 'Robotics', end: '2027-06' }];
    });
    expect(answer('Degree', workday, ms)).toBe('Masters');
  });

  it('country: United States, not a lookalike', () => {
    expect(answer('Country', ['United States Minor Outlying Islands', 'United States', 'Canada'])).toBe('United States');
    expect(answer('Country', ['United States of America', 'Canada'])).toBe('United States of America');
  });
});

describe('textFor', () => {
  const grad = () => must(matchField({ label: 'Expected Graduation Date', kind: 'text' }, testProfile()));

  it('formats a month for text, month and date inputs', () => {
    expect(textFor(grad())).toBe('05/2026');
    expect(textFor(grad(), 'month')).toBe('2026-05');
    expect(textFor(grad(), 'date')).toBeUndefined(); // 没有具体到日，不编
    expect(textFor(grad(), 'week')).toBeUndefined();
    expect(textFor(grad(), 'number')).toBeUndefined();
  });

  it('a month in a dropdown must match exactly', () => {
    const m = must(matchField({ label: 'Graduation Date', kind: 'select' }, testProfile()));
    expect(chooseOptionIndex(m, ['April 2026', 'May 2026', 'June 2026'])).toBe(1);
    expect(chooseOptionIndex(m, ['2025', '2026'])).toBeUndefined();
  });

  it('plain text', () => {
    expect(textFor(must(matchField({ label: 'Email', kind: 'text' }, testProfile())))).toBe('ada@example.com');
    expect(normLabel('Email*')).toBe('email');
  });
});

describe('dates for date pickers', () => {
  it.each([
    ['January 1, 2027', { year: 2027, month: 1, day: 1 }],
    ['Jan 1 2027', { year: 2027, month: 1, day: 1 }],
    ['Sept. 15, 2026', { year: 2026, month: 9, day: 15 }],
    ['March 3rd, 2027', { year: 2027, month: 3, day: 3 }],
    ['1 January 2027', { year: 2027, month: 1, day: 1 }],
    ['01/01/2027', { year: 2027, month: 1, day: 1 }],
    ['6/30/2026', { year: 2026, month: 6, day: 30 }],
    ['2027-01-01', { year: 2027, month: 1, day: 1 }],
  ])('%s', (text, date) => {
    expect(parseDate(text)).toEqual(date);
  });

  it.each([
    'June 2026', // 没有日
    'Immediately',
    '2 weeks after offer',
    '2027',
    'February 30, 2027', // 不存在的日子
    '13/01/2027', // 没有 13 月（日 / 月 / 年的写法不认）
    'Ju 1, 2027', // 月份缩写太短，猜不出
    'Summer 1, 2027',
  ])('not a date: %s', (text) => {
    expect(parseDate(text)).toBeUndefined();
  });

  it('parts for split month / year boxes (Workday): as many parts as the text has', () => {
    expect(textDateParts('2025-09')).toEqual({ year: 2025, month: 9 });
    expect(textDateParts('9/2025')).toEqual({ year: 2025, month: 9 });
    expect(textDateParts(' 2021 ')).toEqual({ year: 2021 });
    expect(textDateParts('January 4, 2027')).toEqual({ year: 2027, month: 1, day: 4 });
    expect(textDateParts('2025-13')).toBeUndefined();
    expect(textDateParts('13/2025')).toBeUndefined();
    expect(textDateParts('June 2026')).toBeUndefined();
    expect(textDateParts('soon')).toBeUndefined();
    const match = (value: FieldMatch['value']): FieldMatch => ({ key: 'k', value, source: 'adapter', mode: 'loose' });
    expect(datePartsFor(match({ type: 'month', ym: '2026-05' }))).toEqual({ year: 2026, month: 5 });
    expect(datePartsFor(match({ type: 'text', text: '2026' }))).toEqual({ year: 2026 });
    expect(datePartsFor(match({ type: 'bool', value: true }))).toBeUndefined();
  });

  const startDate = (value: string) =>
    must(
      matchField(
        { label: 'When can you start a new role?', kind: 'date' },
        testProfile((p) => (p.preferences = { ...p.preferences, startDate: value })),
      ),
    );

  it('the start date question is recognized in a date box too', () => {
    expect(startDate('January 1, 2027').key).toBe('preferences.startDate');
  });

  it('writes MM/DD/YYYY for a date picker and YYYY-MM-DD for <input type=date>', () => {
    expect(dateFor(startDate('January 1, 2027'), 'MM/DD/YYYY')).toBe('01/01/2027');
    expect(dateFor(startDate('January 1, 2027'), 'YYYY-MM-DD')).toBe('2027-01-01');
    expect(dateFor(startDate('June 2026'), 'MM/DD/YYYY')).toBeUndefined();
  });

  it('a month (graduation) is not turned into a day', () => {
    const grad = must(matchField({ label: 'Expected Graduation Date', kind: 'date' }, testProfile()));
    expect(grad.value.type).toBe('month');
    expect(dateFor(grad, 'MM/DD/YYYY')).toBeUndefined();
  });
});
