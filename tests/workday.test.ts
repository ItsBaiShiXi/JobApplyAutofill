// @vitest-environment jsdom
// Workday adapter 对照 fixtures/workday/ 的真实页面（2026-12-20 我在自己的浏览器里存的 Adobe 6 步，个人信息换成了假的）：
// 每一步收到哪些题、题型、必填、直接认出来的 profile 字段，已有值怎么读；再看几道题规则的结论，
// 和下拉框在 fixture 上装一个假的展开列表以后，Fill 能不能选进去。
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { detectAdapter } from '@/lib/adapters';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { workday } from '@/lib/adapters/workday';
import { currentValue, fillForm } from '@/lib/fill/fillForm';
import { matchField } from '@/lib/mapping/fieldMatcher';
import { profileValue } from '@/lib/mapping/profileValue';
import { testProfile } from './testProfile';
import { fakeAddButtons, fakeListboxes } from './workdayFakes';

const load = (name: string) =>
  new DOMParser().parseFromString(readFileSync(`fixtures/workday/${name}.html`, 'utf8'), 'text/html');

/** [题型（可多选的带 []）, 题目, 必填, 直接认出来的 profile 字段] */
const summary = (f: FieldDescriptor) => [`${f.kind}${f.multiple ? '[]' : ''}`, f.label, f.required, f.profileKey ?? ''];

const ADOBE = { company: 'Adobe', title: '2027 University Graduate - Software Engineer' };

describe('workday.detect', () => {
  it.each([
    'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083/apply/applyManually',
    'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Senior-Robotics-Software-Engineer_JR2028164',
  ])('%s', (url) => {
    expect(workday.detect(new URL(url), document)).toBe(true);
    expect(detectAdapter(new URL(url), document)?.id).toBe('workday');
  });

  it.each(['https://www.myworkday.com/adobe/d/home.htmld', 'http://adobe.wd5.myworkdayjobs.com/en-US/x/job/y', 'https://jobs.lever.co/a/b'])(
    'not %s',
    (url) => {
      expect(workday.detect(new URL(url), document)).toBe(false);
    },
  );
});

describe('JD pages', () => {
  it.each([
    ['adobe-jd', ADOBE],
    // 页头 "CAREERS AT NVIDIA"；JobPosting 里是法人名 "2100 NVIDIA USA"
    ['nvidia-jd', { company: 'NVIDIA', title: 'Senior Robotics Software Engineer' }],
  ])('%s is not a form; job meta', (name, meta) => {
    const doc = load(name);
    expect(workday.isApplicationForm(doc)).toBe(false);
    expect(workday.collectFields(doc)).toEqual([]);
    expect(workday.getJobMeta(doc)).toEqual(meta);
  });

  it('company name: the JobPosting name without its entity number and country, then the tenant', () => {
    const page = (head: string) => new DOMParser().parseFromString(`<head>${head}</head><body></body>`, 'text/html');
    const jobPosting = (name: string) =>
      `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', hiringOrganization: { name } })}</script>`;
    expect(workday.getJobMeta(page(jobPosting('2100 NVIDIA USA'))).company).toBe('NVIDIA');
    expect(workday.getJobMeta(page(jobPosting('Boston Dynamics'))).company).toBe('Boston Dynamics');
    expect(workday.getJobMeta(page('<link rel="canonical" href="https://salesforce.wd12.myworkdayjobs.com/x/job/y">')).company).toBe(
      'Salesforce',
    );
    expect(workday.getJobMeta(page('<script type="application/ld+json">{bad</script>')).company).toBe('');
    // 页头比 JobPosting 里的法人名可靠
    const both = new DOMParser().parseFromString(
      `<head>${jobPosting('1000 Example Holdings USA')}</head><body><div data-automation-id="headerTitle">CAREERS AT BOSTON DYNAMICS</div></body>`,
      'text/html',
    );
    expect(workday.getJobMeta(both).company).toBe('BOSTON DYNAMICS');
  });
});

describe('fixtures/workday/adobe-my-information', () => {
  const doc = load('adobe-my-information');
  const fields = workday.collectFields(doc);

  it('is an application form; job meta from the step header and the tenant', () => {
    expect(workday.isApplicationForm(doc)).toBe(true);
    expect(workday.getJobMeta(doc)).toEqual(ADOBE);
    expect(workday.resumeInput(doc)).toBeNull();
  });

  it('every question, in page order', () => {
    expect(fields.map(summary)).toEqual([
      ['combobox', 'How Did You Hear About Us?', true, 'preferences.howDidYouHear'],
      ['radio', 'Have you been employed by Adobe in the past?', true, ''],
      ['select', 'Country', true, 'personal.location.country'],
      ['text', 'First Name', true, 'personal.firstName'],
      ['text', 'Last Name', true, 'personal.lastName'],
      ['text', 'Address Line 1', false, ''],
      ['text', 'Address Line 2', false, ''],
      ['text', 'City', false, 'personal.location.city'],
      ['select', 'State', false, 'personal.location.state'],
      ['text', 'Postal Code', false, 'personal.location.zip'],
      ['text', 'Email', true, 'personal.email'],
      ['select', 'Phone Device Type', true, ''],
      ['combobox', 'Country Phone Code', true, ''],
      ['text', 'Phone Number', true, 'personal.phoneNational'],
      ['text', 'Phone Extension', false, ''],
    ]);
  });

  it('the radio group reads its options; dropdowns are the buttons, not the inputs that hold their ids', () => {
    const radio = fields.find((f) => f.kind === 'radio');
    expect(radio?.options).toEqual(['Yes', 'No']);
    expect(fields.filter((f) => f.kind === 'select').every((f) => f.el instanceof HTMLButtonElement)).toBe(true);
    expect(fields.some((f) => f.el instanceof HTMLInputElement && f.el.id === '' && f.kind === 'text')).toBe(false);
  });

  it('values Workday already picked are kept; empty dropdowns and search boxes read as empty', () => {
    const value = (label: string) => {
      const field = fields.find((f) => f.label === label);
      return field ? currentValue(field) : 'missing';
    };
    expect(value('Country')).toBe('United States of America');
    expect(value('Phone Device Type')).toBe('Mobile');
    expect(value('Country Phone Code')).toBe('United States of America (+1)');
    expect(value('State')).toBeUndefined();
    expect(value('How Did You Hear About Us?')).toBeUndefined();
    expect(value('Have you been employed by Adobe in the past?')).toBeUndefined();
  });

  it('the phone number goes in without +1: the country phone code is its own field', () => {
    const phone = fields.find((f) => f.label === 'Phone Number');
    expect(phone?.profileKey && profileValue(testProfile(), phone.profileKey)).toEqual({ type: 'text', text: '415 555 0100' });
  });
});

describe('fixtures/workday/adobe-my-experience', () => {
  /** [题型, 题目, 必填, 块里的哪一项] */
  const blockSummary = (f: FieldDescriptor) => [`${f.kind}${f.multiple ? '[]' : ''}`, f.label, f.required, f.entry ? `${f.entry.list}.${f.entry.slot}` : f.profileKey ?? ''];

  it('collects the work experience and education blocks: each question knows its block and what it is', () => {
    const doc = load('adobe-my-experience');
    const fields = workday.collectFields(doc);
    expect(fields.map(blockSummary)).toEqual([
      ['text', 'Work Experience 1: Job Title', true, 'experience.title'],
      ['text', 'Work Experience 1: Company', true, 'experience.company'],
      ['text', 'Work Experience 1: Location', false, 'experience.location'],
      ['checkbox', 'Work Experience 1: I currently work here', false, 'experience.current'],
      ['date', 'Work Experience 1: From', true, 'experience.start'],
      ['date', 'Work Experience 1: To', true, 'experience.end'],
      ['textarea', 'Work Experience 1: Role Description', false, 'experience.description'],
      ['text', 'Education 1: School or University', true, 'education.school'],
      ['select', 'Education 1: Degree', true, 'education.degree'],
      ['combobox', 'Education 1: Field of Study', false, 'education.major'],
      ['text', 'Education 1: Overall Result (GPA)', false, 'education.gpa'],
      ['date', 'Education 1: From', false, 'education.start'],
      ['date', 'Education 1: To (Actual or Expected)', false, 'education.end'],
      ['combobox[]', 'Type to Add Skills', false, ''],
      ['file', 'Upload a file (5MB max)', true, ''],
      ['text', 'Share your LinkedIn Profile site', false, 'links.linkedin'],
    ]);
    // 块里的题不带 profileKey（由 Fill 按块对上的那一条定），也不带往上找到的块标题当说明
    const blockFields = fields.filter((f) => f.entry);
    expect(blockFields.every((f) => f.profileKey === undefined && f.description === undefined)).toBe(true);
    const [experience, education] = workday.entrySections?.(doc) ?? [];
    expect(new Set(blockFields.map((f) => f.entry?.block))).toEqual(new Set([experience?.blocks[0], education?.blocks[0]]));
    // 分段日期：整个 role=group 算一道题
    expect(fields.find((f) => f.label === 'Work Experience 1: From')?.el.getAttribute('data-automation-id')).toBe('dateInputWrapper');
  });

  it('a question in a block it does not know, and blocks of other kinds (Certifications), are not collected', () => {
    const doc = load('adobe-my-experience');
    const question = (name: string) =>
      `<div data-automation-id="formField-${name}"><label for="x-${name}">${name}</label><input type="text" id="x-${name}"></div>`;
    doc.querySelector('[aria-labelledby="Work-Experience-1-panel"]')?.insertAdjacentHTML('beforeend', question('supervisorName'));
    doc.querySelector('[aria-labelledby="Certifications-section"]')?.insertAdjacentHTML(
      'beforeend',
      `<div role="group" aria-labelledby="Certifications-1-panel"><h5 id="Certifications-1-panel">Certifications 1</h5>${question('certification')}</div>`,
    );
    const labels = workday.collectFields(doc).map((f) => f.label);
    expect(labels).toHaveLength(16);
    expect(labels.filter((l) => /supervisorName|certification/.test(l))).toEqual([]);
    expect(workday.entrySections?.(doc).map((s) => s.name)).toEqual(['Work Experience', 'Education']);
  });

  it('the two kinds of blocks, each with its own Add button; Certifications is not one of them', () => {
    const sections = workday.entrySections?.(load('adobe-my-experience')) ?? [];
    expect(sections.map((s) => [s.list, s.name, s.blocks.length, s.add?.textContent])).toEqual([
      ['experience', 'Work Experience', 1, 'Add Another'],
      ['education', 'Education', 1, 'Add Another'],
    ]);
    expect(workday.entrySections?.(load('adobe-my-information'))).toEqual([]);
  });

  it('reads what is already there: split dates, the degree, a ticked box hides "To"', () => {
    const fields = workday.collectFields(load('adobe-my-experience-filled'));
    const value = (label: string) => {
      const field = fields.find((f) => f.label === label);
      return field ? currentValue(field) : 'missing';
    };
    expect(value('Work Experience 1: Company')).toBe('Example Company 1');
    expect(value('Work Experience 1: From')).toBe('09/2025');
    expect(value('Work Experience 1: To')).toBe('missing'); // I currently work here 勾上了
    expect(value('Education 1: Degree')).toBe('Bachelors');
    expect(value('Education 1: Field of Study')).toBe('Computer and Information Science');
    expect(value('Education 1: From')).toBe('2021');
    expect(value('Education 1: To (Actual or Expected)')).toBe('2025');
    expect(currentValue(workday.collectFields(load('adobe-my-experience')).find((f) => f.kind === 'date') ?? fields[0]!)).toBeUndefined();
  });

  const twoJobs = () =>
    testProfile((p) => {
      p.experience = [
        { company: 'Difference Engines', title: 'Software Engineer', location: 'London', start: '2025-10', current: true, bullets: ['Built the mill', 'Wrote the first program'] },
        { company: 'Analytical Engines', title: 'Software Engineer Intern', start: '2025-06', end: '2025-09' },
      ];
      p.education = [{ school: 'University of California, Berkeley', degree: 'Bachelor of Science', major: 'Computer Science', start: '2022-08', end: '2026-05', gpa: '3.8' }];
    });
  const DEGREES = ['High School', 'Associates', 'Bachelors', 'Masters', 'Doctorate'];

  it('Fill adds a block for the second job and fills every block from its own entry; Next is never clicked', async () => {
    const doc = load('adobe-my-experience');
    const add = fakeAddButtons(doc, load('adobe-my-experience'));
    fakeListboxes(doc, () => DEGREES);
    const next = vi.fn();
    doc.querySelector('[data-automation-id="pageFooterNextButton"]')?.addEventListener('click', next);

    const report = await fillForm(workday, doc, { profile: twoJobs() });
    expect(add.clicks()).toBe(1);
    expect(report.entries).toEqual([{ section: 'Work Experience', added: 1, missing: 0 }]);
    const got = Object.fromEntries(report.fields.filter((r) => r.field.entry).map((r) => [r.field.label, r.value ?? r.reason]));
    expect(got).toEqual({
      'Work Experience 1: Job Title': 'Software Engineer',
      'Work Experience 1: Company': 'Difference Engines',
      'Work Experience 1: Location': 'London',
      'Work Experience 1: I currently work here': 'checked', // 勾上以后 To 没了，报告里也不提
      'Work Experience 1: From': '10/2025',
      'Work Experience 1: Role Description': 'Built the mill\nWrote the first program',
      'Work Experience 2: Job Title': 'Software Engineer Intern',
      'Work Experience 2: Company': 'Analytical Engines',
      'Work Experience 2: Location': 'no answer in profile',
      'Work Experience 2: I currently work here': 'unchecked',
      'Work Experience 2: From': '06/2025',
      'Work Experience 2: To': '09/2025',
      'Work Experience 2: Role Description': 'no answer in profile',
      'Education 1: School or University': 'University of California, Berkeley',
      'Education 1: Degree': 'Bachelors',
      'Education 1: Field of Study': 'Workday search box: not supported yet, choose it yourself',
      'Education 1: Overall Result (GPA)': '3.8',
      'Education 1: From': '2022',
      'Education 1: To (Actual or Expected)': '2026',
    });
    expect(report.fields.find((r) => r.field.label === 'Work Experience 2: To')?.match?.key).toBe('experience.1.end');
    // 月 / 年两格都写了
    expect(doc.querySelector<HTMLInputElement>('[id$="--startDate-dateSectionMonth-input"]')?.value).toBe('10');
    expect(doc.querySelector<HTMLInputElement>('[id$="--startDate-dateSectionYear-input"]')?.value).toBe('2025');
    expect(next).not.toHaveBeenCalled();

    // 再点一次 Fill：块已经够了，不再加；填过的都留着（没勾的框读不出“有值”，照常再写一遍“不勾”）
    const again = await fillForm(workday, doc, { profile: twoJobs() });
    expect(add.clicks()).toBe(1);
    expect(again.entries).toBeUndefined();
    expect(again.fields.filter((r) => r.field.entry && r.status === 'filled').map((r) => [r.field.label, r.value])).toEqual([
      ['Work Experience 2: I currently work here', 'unchecked'],
    ]);
  });

  it('a block that already holds a job not in my profile is left alone; my job gets a new block', async () => {
    const doc = load('adobe-my-experience-filled');
    const add = fakeAddButtons(doc, load('adobe-my-experience'));
    fakeListboxes(doc, () => DEGREES);
    const report = await fillForm(workday, doc, { profile: testProfile() });
    expect(add.clicks()).toBe(2);
    expect(report.entries).toEqual([
      { section: 'Work Experience', added: 1, missing: 0 },
      { section: 'Education', added: 1, missing: 0 },
    ]);
    const result = (label: string) => report.fields.find((r) => r.field.label === label);
    expect(result('Work Experience 1: Company')).toMatchObject({ status: 'kept', value: 'Example Company 1' });
    expect(result('Work Experience 1: Location')).toMatchObject({
      status: 'unfilled',
      reason: 'this block is for "Example Company 1", which is not in your profile: check it yourself',
    });
    expect(result('Work Experience 2: Company')).toMatchObject({ status: 'filled', value: 'Analytical Engines' });
    expect(result('Education 1: Overall Result (GPA)')).toMatchObject({ status: 'kept', value: '3.9' });
    expect(result('Education 2: School or University')).toMatchObject({ status: 'filled', value: 'University of California, Berkeley' });
  });

  it('a block with my company (any case, with "Inc.") is mine: its empty questions are filled, no new block', async () => {
    const doc = load('adobe-my-experience-filled');
    const add = fakeAddButtons(doc, load('adobe-my-experience'));
    const profile = testProfile((p) => {
      p.experience = [{ company: 'example company 1, inc.', title: 'Software Engineer', location: 'Oakland', start: '2025-09', current: true }];
      p.education = [{ school: 'Example University 2', degree: 'Bachelor of Science', major: 'Computer Science', end: '2025-06' }];
    });
    const report = await fillForm(workday, doc, { profile });
    expect(add.clicks()).toBe(0);
    expect(report.entries).toBeUndefined();
    expect(report.fields.find((r) => r.field.label === 'Work Experience 1: Location')).toMatchObject({ status: 'filled', value: 'Oakland' });
  });

  it('Fill does not upload a second resume when one is already attached', async () => {
    const doc = load('adobe-my-experience-filled');
    const resume = new File(['%PDF-1.4'], 'Ada_Lovelace_Resume.pdf', { type: 'application/pdf' });
    const profile = testProfile((p) => {
      p.experience = [];
      p.education = [];
    });
    const report = await fillForm(workday, doc, { profile, resume });
    expect(report.resume).toEqual({ status: 'kept', fileName: 'Ada_Lovelace_Resume_VersionA_SWE.pdf' });
    expect(workday.resumeInput(doc)?.files?.length ?? 0).toBe(0);
  });

  it('finds the resume box, and a resume uploaded before', () => {
    const empty = load('adobe-my-experience');
    const filled = load('adobe-my-experience-filled');
    expect(workday.resumeInput(empty)?.type).toBe('file');
    expect(workday.attachedResume?.(empty)).toBeUndefined();
    expect(workday.attachedResume?.(filled)).toBe('Ada_Lovelace_Resume_VersionA_SWE.pdf');
  });
});

describe('fixtures/workday/adobe-questions', () => {
  it('Application Questions 1 of 2: Yes/No dropdowns and one group of checkboxes', () => {
    const fields = workday.collectFields(load('adobe-questions-1'));
    expect(fields.map(summary)).toEqual([
      ['select', 'Are you of legal age to work in the country in which this position will be based?', true, ''],
      ['checkbox[]', 'Have you ever worked at Adobe in the following capacity', true, ''],
      ['select', 'Are you willing to submit a background check during the hiring process?', true, ''],
      [
        'select',
        'If you are offered employment by Adobe, can you provide documentation establishing your identity and right to work in the country where this position will be based?',
        true,
        '',
      ],
      [
        'select',
        'Are you able to work on a daily basis in the work location listed for this position? If not, are you willing to relocate at your own expense to accept a position with Adobe?',
        true,
        '',
      ],
      [
        'select',
        'Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status, spouse visa, etc)?',
        true,
        '',
      ],
    ]);
    expect(fields[1]?.options).toEqual(['Employee', 'Intern', 'Temporary Agency or Vendor', 'Other', 'I have not worked for Adobe in the past.']);
    expect(fields[1]?.inputs).toHaveLength(5);
  });

  it('what the rules answer (the background check is left to me, the legal-age question goes to Claude)', () => {
    const profile = testProfile();
    const keys = workday.collectFields(load('adobe-questions-1')).map((f) => matchField(f, profile)?.key ?? '');
    expect(keys).toEqual([
      '',
      '',
      '',
      'workAuth.authorizedUS',
      'preferences.relocate',
      'workAuth.needsSponsorshipFuture',
    ]);
  });

  it('Application Questions 2 of 2: answered dropdowns and text boxes read back', () => {
    const fields = workday.collectFields(load('adobe-questions-2'));
    expect(fields.map(summary)).toEqual([
      ['select', 'Which one of the following best describes your current status?', true, ''],
      ['textarea', 'What is your current estimated graduation date (please enter in this format MM/YYYY)?', true, ''],
      ['textarea', 'What is your degree major and/or minor?', true, ''],
      ['textarea', 'For PhD candidates, what is your focus area or research statement?', false, ''],
      ['select', 'Do you have any competing offer deadlines?', true, ''],
    ]);
    expect(fields.map(currentValue)).toEqual([
      expect.stringMatching(/^I’ve completed an undergraduate or graduate degree program/),
      '05/2027',
      'Computer Science',
      undefined,
      'No',
    ]);
  });
});

describe('fixtures/workday/adobe-disclosures', () => {
  const fields = () => workday.collectFields(load('adobe-disclosures'));

  it('EEO dropdowns are recognized; the terms checkbox carries the statement above it', () => {
    const all = fields();
    expect(all.map(summary)).toEqual([
      ['select', 'Please select your veteran status.', true, 'eeo.veteran'],
      ['select', 'Please select your gender.', true, 'eeo.gender'],
      ['select', 'Please select your ethnicity.', true, 'eeo.raceEthnicity'],
      ['checkbox', 'Check this box to confirm the statement above.', true, ''],
    ]);
    expect(all[3]?.description).toMatch(/^Adobe will collect, use and retain your information/);
    expect(all[3]?.description).toContain('Recruitment and Applicant Privacy Policy');
  });

  it('Fill picks from a dropdown list that opens on click; the terms box stays for me (it mentions background checks)', async () => {
    const doc = load('adobe-disclosures');
    fakeListboxes(doc, (button) => (button.name === 'gender' ? ['Female', 'Male', 'I do not wish to answer'] : ['Option A', 'Option B']));
    const report = await fillForm(workday, doc, { profile: testProfile(), autoAgree: true });
    const result = (label: string) => report.fields.find((r) => r.field.label === label);
    expect(result('Please select your gender.')).toMatchObject({ status: 'filled', value: 'Female' });
    // 选项里没有 profile 的答案：不猜，收起列表
    expect(result('Please select your veteran status.')).toMatchObject({ status: 'unfilled' });
    expect(doc.querySelectorAll('[role=listbox]:not([aria-label="items selected"])')).toHaveLength(0);
    expect(result('Check this box to confirm the statement above.')).toMatchObject({ status: 'unfilled', reason: 'needs your confirmation' });
  });
});

describe('workday.stepName', () => {
  it.each([
    // 进度条上只有 "current step 1 of 6"：用这一步的标题
    ['adobe-my-information', 'My Information'],
    ['adobe-my-experience', 'My Experience'],
    ['adobe-questions-1', 'Application Questions 1 of 2'],
    ['adobe-questions-2', 'Application Questions 2 of 2'],
    ['adobe-disclosures', 'Voluntary Disclosures'],
  ])('%s → %s', (name, step) => {
    expect(workday.stepName?.(load(name))).toBe(step);
  });
});

describe('workday.onStepChange', () => {
  it('calls back when the wizard moves to another step, not when the same step re-renders', async () => {
    const doc = load('adobe-my-information');
    const cb = vi.fn();
    const stop = workday.onStepChange?.(doc, cb);
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    // 同一步里打字、加节点：不算
    doc.querySelector('[data-automation-id="applyFlowMyInfoPage"]')?.append(doc.createElement('div'));
    await flush();
    expect(cb).not.toHaveBeenCalled();

    // 换成 My Experience：容器换了、进度条上的名字也变了
    const page = doc.querySelector('[data-automation-id="applyFlowMyInfoPage"]');
    const next = doc.createElement('div');
    next.setAttribute('data-automation-id', 'applyFlowMyExpPage');
    page?.replaceWith(next);
    const labels = doc.querySelectorAll('[data-automation-id="progressBarActiveStep"] label');
    const last = labels[labels.length - 1];
    if (last) last.textContent = 'My Experience';
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);

    stop?.();
    next.setAttribute('data-automation-id', 'applyFlowReviewPage');
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
