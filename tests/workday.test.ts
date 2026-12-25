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
  it('work experience and education blocks (step 3) and split dates are not collected yet', () => {
    for (const name of ['adobe-my-experience', 'adobe-my-experience-filled']) {
      const fields = workday.collectFields(load(name));
      expect(fields.map(summary), name).toEqual([
        ['combobox[]', 'Type to Add Skills', false, ''],
        ['file', 'Upload a file (5MB max)', true, ''],
        ['text', 'Share your LinkedIn Profile site', false, 'links.linkedin'],
      ]);
    }
  });

  it('Fill does not upload a second resume when one is already attached', async () => {
    const doc = load('adobe-my-experience-filled');
    const resume = new File(['%PDF-1.4'], 'Ada_Lovelace_Resume.pdf', { type: 'application/pdf' });
    const report = await fillForm(workday, doc, { profile: testProfile(), resume });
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
    // 假的展开列表：点按钮在 body 下画出 role=listbox，点选项把按钮上的字换掉，按 Esc 收起
    doc.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') for (const list of doc.querySelectorAll('body > ul[role=listbox]')) list.remove();
    });
    for (const button of doc.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')) {
      button.addEventListener('click', () => {
        const list = doc.createElement('ul');
        list.setAttribute('role', 'listbox');
        const options =
          button.name === 'gender' ? ['Female', 'Male', 'I do not wish to answer'] : ['Option A', 'Option B'];
        for (const text of options) {
          const li = doc.createElement('li');
          li.setAttribute('role', 'option');
          li.textContent = text;
          li.addEventListener('click', () => {
            button.textContent = text;
            button.value = 'id-of-' + text;
            list.remove();
          });
          list.append(li);
        }
        doc.body.append(list);
      });
    }
    const report = await fillForm(workday, doc, { profile: testProfile(), autoAgree: true });
    const result = (label: string) => report.fields.find((r) => r.field.label === label);
    expect(result('Please select your gender.')).toMatchObject({ status: 'filled', value: 'Female' });
    // 选项里没有 profile 的答案：不猜，收起列表
    expect(result('Please select your veteran status.')).toMatchObject({ status: 'unfilled' });
    expect(doc.querySelectorAll('[role=listbox]:not([aria-label="items selected"])')).toHaveLength(0);
    expect(result('Check this box to confirm the statement above.')).toMatchObject({ status: 'unfilled', reason: 'needs your confirmation' });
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
