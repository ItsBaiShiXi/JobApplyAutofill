// @vitest-environment jsdom
// 填表主流程在 jsdom 里的部分：普通输入框、原生 select、radio、单个 checkbox、已有值不动、
// 没填的原因、第二遍才出现的题、填的过程中被拿掉的题、简历的几种情况；同意类题（自动同意确认类，仲裁、选择留给我）。
// react-select 和真正的文件上传（jsdom 没有 DataTransfer）在 e2e 的 overlay.spec.ts 里测。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectFields } from '@/lib/adapters/collect';
import type { AtsAdapter, FieldDescriptor } from '@/lib/adapters/types';
import { agreeTo, fillField, fillForm, type FieldResult } from '@/lib/fill/fillForm';
import { testProfile } from './testProfile';

const FORM = `
  <div role="group" aria-labelledby="resume-label">
    <div id="resume-label">Resume/CV</div>
    <input type="file" id="resume" required>
  </div>
  <label for="first_name">First Name</label><input id="first_name" required>
  <label for="email">Email</label><input id="email" type="email">
  <label for="preferred">Preferred Name</label><input id="preferred" value="Addy">
  <label for="country">Country</label>
  <select id="country"><option value="">Select...</option><option>Canada</option><option>United States</option></select>
  <fieldset>
    <legend>Are you legally authorized to work in the United States?</legend>
    <label><input type="radio" name="auth" value="1">Yes</label>
    <label><input type="radio" name="auth" value="0">No</label>
  </fieldset>
  <label for="salary">What are your salary expectations?</label><input id="salary">
  <label><input type="checkbox" id="consent"> I have read and agree to the privacy policy</label>
  <label for="color">Favorite color</label><input id="color">
`;

function setup(html = FORM): { form: HTMLFormElement; adapter: AtsAdapter } {
  document.body.innerHTML = `<form id="application-form">${html}</form>`;
  const form = document.querySelector('form');
  if (!form) throw new Error('no form');
  const adapter: AtsAdapter = {
    id: 'greenhouse',
    detect: () => true,
    isApplicationForm: () => true,
    getJobMeta: () => ({ company: 'Acme', title: 'Engineer' }),
    resumeInput: (doc) => doc.querySelector<HTMLInputElement>('#resume'),
    collectFields: () =>
      collectFields(form, { profileKey: (el) => (el.id === 'first_name' ? 'personal.firstName' : undefined) }),
  };
  return { form, adapter };
}

const byLabel = (fields: FieldResult[]) => new Map(fields.map((r) => [r.field.label, r]));
const $ = <E extends Element>(selector: string) => {
  const el = document.querySelector<E>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('fillForm', () => {
  it('fills what the profile answers, keeps existing values and says why the rest is empty', async () => {
    const { adapter } = setup();
    const report = await fillForm(adapter, document, { profile: testProfile() });
    const results = byLabel(report.fields);

    expect(results.get('First Name')).toMatchObject({
      status: 'filled',
      value: 'Ada',
      match: { key: 'personal.firstName', source: 'adapter' },
    });
    expect(results.get('Email')).toMatchObject({ status: 'filled', value: 'ada@example.com', match: { source: 'rule' } });
    expect(results.get('Preferred Name')).toMatchObject({ status: 'kept', value: 'Addy' });
    expect(results.get('Country')).toMatchObject({ status: 'filled', value: 'United States' });
    expect(results.get('Are you legally authorized to work in the United States?')).toMatchObject({
      status: 'filled',
      value: 'Yes',
      sensitive: 'work_auth',
    });
    expect(results.get('What are your salary expectations?')).toMatchObject({
      status: 'unfilled',
      reason: 'salary: fill in yourself',
    });
    expect(results.get('I have read and agree to the privacy policy')).toMatchObject({
      status: 'unfilled',
      reason: 'optional: answer yourself',
    });
    expect(results.get('Favorite color')).toMatchObject({ status: 'unfilled', reason: 'no answer in profile' });
    expect(results.get('Resume/CV')).toMatchObject({ status: 'unfilled', reason: 'no resume chosen' });
    expect(report.resume).toEqual({ status: 'none' });
    // 留给我答的、规则没有答案的都不算“写的时候出错”（自动存页面时分开数）
    expect(report.fields.filter((r) => r.failed)).toEqual([]);

    // 页面上真的写进去了；本来有的值、同意题、薪资题没动
    expect($<HTMLInputElement>('#first_name').value).toBe('Ada');
    expect($<HTMLInputElement>('#preferred').value).toBe('Addy');
    expect($<HTMLSelectElement>('#country').value).toBe('United States');
    expect($<HTMLInputElement>('input[name=auth][value="1"]').checked).toBe(true);
    expect($<HTMLInputElement>('#salary').value).toBe('');
    expect($<HTMLInputElement>('#consent').checked).toBe(false);
  });

  it('a recognized question with an empty profile value says so, not "no rule"', async () => {
    const { adapter } = setup(`
      <label for="gender">Gender</label>
      <select id="gender"><option value="">Select...</option><option>Female</option><option>Male</option></select>
      <label for="clearance">Do you currently hold an active security clearance?</label>
      <select id="clearance"><option value="">Select...</option><option>Yes</option><option>No</option></select>
      <label for="itar">Export control: describe your U.S. person status</label><textarea id="itar"></textarea>
    `);
    const profile = testProfile((p) => {
      p.eeo = { ...p.eeo, gender: '' };
    });
    const results = byLabel((await fillForm(adapter, document, { profile })).fields);
    expect(results.get('Gender')).toMatchObject({ status: 'unfilled', reason: 'no answer in profile' });
    expect(results.get('Do you currently hold an active security clearance?')).toMatchObject({
      status: 'unfilled',
      reason: 'sensitive: no rule for this wording',
    });
    // 题目文字像 U.S. person 规则，但那条规则只管选择题，问答题不算认得出
    expect(results.get('Export control: describe your U.S. person status')).toMatchObject({
      status: 'unfilled',
      reason: 'sensitive: no rule for this wording',
    });
  });

  it('reports fields in page order', async () => {
    const { adapter } = setup();
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(report.fields.map((r) => r.field.label)).toEqual([
      'Resume/CV',
      'First Name',
      'Email',
      'Preferred Name',
      'Country',
      'Are you legally authorized to work in the United States?',
      'What are your salary expectations?',
      'I have read and agree to the privacy policy',
      'Favorite color',
    ]);
  });

  it('a second pass fills questions that appear after an earlier answer', async () => {
    const { form, adapter } = setup();
    // 像 Hispanic 选了 No 才出现的 race 题：选了 authorized = Yes 才出现 LinkedIn 题
    form.addEventListener('change', (event) => {
      if ((event.target as HTMLInputElement).name !== 'auth' || document.getElementById('linkedin')) return;
      form.insertAdjacentHTML('beforeend', '<label for="linkedin">LinkedIn Profile</label><input id="linkedin">');
    });
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(byLabel(report.fields).get('LinkedIn Profile')).toMatchObject({
      status: 'filled',
      value: 'https://www.linkedin.com/in/ada',
    });
    expect(report.fields.at(-1)?.field.label).toBe('LinkedIn Profile');
  });

  it('drops questions the page removed while filling', async () => {
    const { form, adapter } = setup();
    form.addEventListener('change', (event) => {
      if ((event.target as Element).id !== 'country') return;
      document.getElementById('color')?.remove();
    });
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(byLabel(report.fields).has('Favorite color')).toBe(false);
  });

  it('an empty-value placeholder option is not an answer, whatever it says', async () => {
    const { adapter } = setup(`
      <label for="school">School</label>
      <select id="school"><option value="">Click Here (If you encounter an issue, try clearing cache)</option>
        <option>Stanford University</option><option>University of California - Berkeley</option></select>
      <label for="level">Highest Education Completed?</label>
      <select id="level"><option value="">Please indicate your highest level of education attained:</option>
        <option>Bachelor's Degree</option></select>`);
    const results = byLabel((await fillForm(adapter, document, { profile: testProfile() })).fields);
    expect(results.get('School')).toMatchObject({ status: 'filled', value: 'University of California - Berkeley' });
    expect(results.get('Highest Education Completed?')).toMatchObject({ status: 'unfilled' });
  });

  it('a second Fill keeps everything it filled the first time', async () => {
    const { adapter } = setup();
    await fillForm(adapter, document, { profile: testProfile() });
    const again = await fillForm(adapter, document, { profile: testProfile() });
    expect(again.fields.filter((r) => r.status === 'filled')).toEqual([]);
    expect(byLabel(again.fields).get('First Name')).toMatchObject({ status: 'kept', value: 'Ada' });
  });

  it('does not upload a resume the page already shows', async () => {
    const { adapter } = setup(FORM.replace('<input type="file" id="resume" required>', '<input type="file" id="resume"><span>ada.pdf</span>'));
    const resume = new File(['%PDF'], 'ada.pdf', { type: 'application/pdf' });
    const report = await fillForm(adapter, document, { profile: testProfile(), resume });
    expect(report.resume).toEqual({ status: 'kept', fileName: 'ada.pdf' });
    expect(byLabel(report.fields).get('Resume/CV')).toMatchObject({ status: 'kept', value: 'ada.pdf' });
  });

  it('says so when the page has no resume input', async () => {
    const { adapter } = setup();
    const resume = new File(['%PDF'], 'ada.pdf', { type: 'application/pdf' });
    const report = await fillForm({ ...adapter, resumeInput: () => null }, document, { profile: testProfile(), resume });
    expect(report.resume).toEqual({ status: 'no-input' });
  });

  it('stops when the content script is invalidated', async () => {
    const { adapter } = setup();
    const controller = new AbortController();
    controller.abort(new Error('context invalidated'));
    await expect(fillForm(adapter, document, { profile: testProfile(), signal: controller.signal })).rejects.toThrow(
      'context invalidated',
    );
    expect($<HTMLInputElement>('#first_name').value).toBe('');
  });
});

// 像 Lever：上传简历后页面解析简历，期间显示 #working；解析结束时会改写地点，所以地点等它读完再填
describe('fillForm: a field the page rewrites after reading the resume', () => {
  const PAGE = `
    <span id="working" style="display: inline">Analyzing resume...</span>
    <label for="location">Current location</label><input id="location">
    <label for="first_name">First Name</label><input id="first_name">
  `;

  function parsingPage(): AtsAdapter {
    const { adapter, form } = setup(PAGE);
    return {
      ...adapter,
      resumeParsing: () => $<HTMLElement>('#working').style.display === 'inline',
      collectFields: () =>
        collectFields(form, {
          profileKey: (el) => (el.id === 'location' ? 'personal.location.city' : el.id === 'first_name' ? 'personal.firstName' : undefined),
        }).map((f) => (f.el.id === 'location' ? { ...f, afterResumeParse: true as const } : f)),
    };
  }

  /** 页面读完简历：可选地先写进解析出来的地点，再藏起 #working */
  const finishParse = (location?: string) => {
    if (location !== undefined) $<HTMLInputElement>('#location').value = location;
    $<HTMLElement>('#working').style.display = 'none';
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fills the other fields first, then the location once the page has read the resume', async () => {
    const adapter = parsingPage();
    let firstNameWhenParseEnded = '';
    setTimeout(() => {
      firstNameWhenParseEnded = $<HTMLInputElement>('#first_name').value;
      finishParse(); // 简历里没有地点
    }, 50);
    const report = await fillForm(adapter, document, { profile: testProfile() });

    expect(firstNameWhenParseEnded).toBe('Ada');
    expect($<HTMLInputElement>('#location').value).toBe('San Francisco');
    expect(report.fields.some((r) => r.restored)).toBe(false); // 页面没改我们填的题
    // 报告仍按页面顺序
    expect(report.fields.map((r) => [r.field.label, r.status])).toEqual([
      ['Current location', 'filled'],
      ['First Name', 'filled'],
    ]);
  });

  it('keeps the location the page read from the resume', async () => {
    const adapter = parsingPage();
    setTimeout(() => finishParse('Oakland, CA'), 50);
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(byLabel(report.fields).get('Current location')).toMatchObject({ status: 'kept', value: 'Oakland, CA' });
  });

  it('does not wait when the page is not reading a resume', async () => {
    const adapter = parsingPage();
    finishParse();
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(byLabel(report.fields).get('Current location')).toMatchObject({ status: 'filled', value: 'San Francisco' });
  });

  it('writes back a field the page changed while reading the resume, and says so', async () => {
    const adapter = parsingPage();
    setTimeout(() => {
      $<HTMLInputElement>('#first_name').value = 'Augusta'; // 页面读简历时改了我们填好的题
      finishParse();
    }, 50);
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect($<HTMLInputElement>('#first_name').value).toBe('Ada');
    expect(byLabel(report.fields).get('First Name')).toMatchObject({ status: 'filled', value: 'Ada', restored: true });
    expect(byLabel(report.fields).get('Current location')).not.toHaveProperty('restored');
  });

  it('does not touch what the page changed in a field I had filled in myself', async () => {
    const adapter = parsingPage();
    $<HTMLInputElement>('#first_name').value = 'Addy'; // 点 Fill 之前我自己填的
    setTimeout(() => {
      $<HTMLInputElement>('#first_name').value = 'Augusta';
      finishParse();
    }, 50);
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect($<HTMLInputElement>('#first_name').value).toBe('Augusta');
    expect(byLabel(report.fields).get('First Name')).toMatchObject({ status: 'kept', value: 'Addy' });
  });

  it('says so when writing a changed field back fails', async () => {
    const { adapter: base, form } = setup(`
      <span id="working" style="display: inline">Analyzing resume...</span>
      <label for="country">Country</label>
      <select id="country"><option value="">Select...</option><option>Canada</option><option>United States</option></select>
    `);
    const adapter: AtsAdapter = {
      ...base,
      resumeParsing: () => $<HTMLElement>('#working').style.display === 'inline',
      collectFields: () => collectFields(form),
    };
    setTimeout(() => {
      // 页面改选了 Canada，还拿掉了 United States
      const select = $<HTMLSelectElement>('#country');
      select.value = 'Canada';
      select.querySelector('option:last-child')?.remove();
      finishParse();
    }, 50);
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(byLabel(report.fields).get('Country')).toMatchObject({
      status: 'unfilled',
      reason: 'the page changed this after reading the resume; writing it again failed: no option matches the profile value',
    });
  });

  it('an unchecked checkbox is not mistaken for a change', async () => {
    const { adapter: base, form } = setup(`
      <span id="working" style="display: inline">Analyzing resume...</span>
      <label><input type="checkbox" id="relocate"> Willing to relocate</label>
    `);
    const adapter: AtsAdapter = {
      ...base,
      resumeParsing: () => $<HTMLElement>('#working').style.display === 'inline',
      collectFields: () => collectFields(form, { profileKey: () => 'preferences.relocate' }),
    };
    const profile = testProfile((p) => {
      p.preferences = { ...p.preferences, relocate: false };
    });
    setTimeout(() => finishParse(), 50);
    const report = await fillForm(adapter, document, { profile });
    // 我们写的是 "unchecked"，页面上读出来是空：比较的是页面上的值，前后一样
    expect(report.fields).toEqual([expect.objectContaining({ status: 'filled', value: 'unchecked' })]);
    expect(report.fields[0]).not.toHaveProperty('restored');
  });

  it('checks nothing on a page that does not read resumes', async () => {
    const { adapter } = setup();
    const report = await fillForm(adapter, document, { profile: testProfile() });
    expect(report.fields.some((r) => r.restored)).toBe(false);
  });

  it('leaves the location alone if the page is still reading the resume after 10 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const adapter = parsingPage();
    const pending = fillForm(adapter, document, { profile: testProfile() });
    let done = false;
    void pending.then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(done).toBe(false); // 还在等
    expect($<HTMLInputElement>('#first_name').value).toBe('Ada');
    expect($<HTMLInputElement>('#location').value).toBe('');
    await vi.advanceTimersByTimeAsync(1_001);
    const report = await pending;

    expect($<HTMLInputElement>('#location').value).toBe('');
    expect(byLabel(report.fields).get('Current location')).toMatchObject({
      status: 'unfilled',
      reason: 'the page is still reading the resume: press Fill again',
    });
  });
});

// 日期框：Ashby 的 react-datepicker 是文本框，要 MM/DD/YYYY；<input type=date> 要 YYYY-MM-DD。
// profile 的开始日期是自由文字，只有写全了年月日才填
describe('fillField: date boxes', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const dateBox = (type: 'text' | 'date', dateFormat?: 'MM/DD/YYYY') => {
    document.body.innerHTML = `<label for="start">When can you start a new role?</label><input id="start" type="${type}">`;
    const el = document.querySelector<HTMLInputElement>('#start');
    if (!el) throw new Error('setup');
    const keys: string[] = [];
    el.addEventListener('keydown', (e) => keys.push(e.key));
    const field: FieldDescriptor = {
      el,
      label: 'When can you start a new role?',
      kind: 'date',
      required: true,
      ...(dateFormat ? { dateFormat } : {}),
    };
    return { el, field, keys };
  };
  const startingOn = (startDate: string) => testProfile((p) => (p.preferences = { ...p.preferences, startDate }));

  it('a date picker gets MM/DD/YYYY, then Escape to close its calendar', async () => {
    const box = dateBox('text', 'MM/DD/YYYY');
    const result = await fillField(box.field, startingOn('January 1, 2027'));
    expect(result).toMatchObject({ status: 'filled', value: '01/01/2027', match: { key: 'preferences.startDate' } });
    expect(box.el.value).toBe('01/01/2027');
    expect(box.keys).toEqual(['Escape']);
  });

  it('<input type=date> gets YYYY-MM-DD', async () => {
    const box = dateBox('date');
    expect(await fillField(box.field, startingOn('January 1, 2027'))).toMatchObject({ status: 'filled', value: '2027-01-01' });
    expect(box.keys).toEqual([]);
  });

  it('a start date without a day is not guessed', async () => {
    const box = dateBox('text', 'MM/DD/YYYY');
    const result = await fillField(box.field, startingOn('June 2026'));
    expect(result).toMatchObject({ status: 'unfilled', reason: '"June 2026" is not a full date (month, day and year)', failed: true });
    expect(box.el.value).toBe('');
  });
});

describe('consent questions', () => {
  const CONSENT = `
    <label><input type="checkbox" id="ai" required> I have read and agree to the AI usage policy</label>
    <label for="policy">AI Policy for Application</label>
    <select id="policy" required aria-describedby="policy-hint"><option value="">Select...</option><option>Yes</option><option>No</option></select>
    <p id="policy-hint">Confirm your understanding by selecting "Yes".</p>
    <label for="certify">I hereby certify that the information above is true</label>
    <select id="certify" required><option value="">Select...</option><option>I certify</option><option>I agree</option></select>
    <fieldset><legend>Agreement to Arbitrate</legend>
      <label><input type="radio" name="arb" required>I understand and agree to the terms of the Agreement to Arbitrate</label>
    </fieldset>
    <label><input type="checkbox" id="terms" required> I acknowledge the terms below</label>
    <p>By agreeing you waive the right to a jury trial: disputes go to binding arbitration.</p>
    <fieldset><legend>We may use AI notetakers to transcribe interviews. Do you consent?</legend>
      <label><input type="radio" name="rec" required>Yes, I consent</label>
      <label><input type="radio" name="rec" required>No, I do not consent</label>
    </fieldset>
    <label><input type="checkbox" id="sms"> I agree to receive text messages about my application</label>
    <label><input type="checkbox" id="bg" required> I consent to a background check</label>
    <label><input type="checkbox" id="privacy"> I have read the privacy notice</label>
    <label><input type="checkbox" id="auth" required> I certify that I am authorized to work in the U.S.</label>
  `;

  async function run(autoAgree: boolean) {
    const { adapter } = setup(CONSENT);
    // “I acknowledge the terms below” 的说明在下面那段：按 aria-describedby 接上
    $('#terms').setAttribute('aria-describedby', 'terms-text');
    const text = document.querySelector('#terms')?.closest('label')?.nextElementSibling;
    text?.setAttribute('id', 'terms-text');
    const report = await fillForm(adapter, document, { profile: testProfile(), autoAgree });
    return byLabel(report.fields);
  }

  it('agrees to required acknowledgments when automatic agreement is on, and lists them as consent', async () => {
    const r = await run(true);
    expect(r.get('I have read and agree to the AI usage policy')).toMatchObject({
      status: 'filled',
      value: 'checked',
      match: { key: 'consent:agree', source: 'consent' },
      consent: 'acknowledge',
    });
    expect($<HTMLInputElement>('#ai').checked).toBe(true);
    expect(r.get('AI Policy for Application')).toMatchObject({ status: 'filled', value: 'Yes' });
    expect($<HTMLSelectElement>('#policy').value).toBe('Yes');
    // 两个选项都像“同意”：拿不准，不选
    expect(r.get('I hereby certify that the information above is true')).toMatchObject({
      status: 'unfilled',
      reason: 'no single option means "I agree": answer yourself',
    });
    expect($<HTMLSelectElement>('#certify').value).toBe('');
  });

  it('never agrees to arbitration, real choices, background checks or optional ones by itself', async () => {
    const r = await run(true);
    expect(r.get('Agreement to Arbitrate')).toMatchObject({
      status: 'unfilled',
      consent: 'arbitration',
      reason: 'arbitration agreement: agree in this panel if you accept it',
    });
    // 题目只写 “I acknowledge”，说明里是仲裁：也算仲裁
    expect(r.get('I acknowledge the terms below')).toMatchObject({ status: 'unfilled', consent: 'arbitration' });
    expect(r.get('We may use AI notetakers to transcribe interviews. Do you consent?')).toMatchObject({
      status: 'unfilled',
      consent: 'choice',
      reason: 'your choice: answer yourself',
    });
    expect(r.get('I agree to receive text messages about my application')).toMatchObject({ status: 'unfilled', consent: 'choice' });
    expect(r.get('I consent to a background check')).toMatchObject({ status: 'unfilled', reason: 'needs your confirmation' });
    expect(r.get('I consent to a background check')?.consent).toBeUndefined();
    expect(r.get('I have read the privacy notice')).toMatchObject({ status: 'unfilled', reason: 'optional: answer yourself' });
    // 像确认、其实是工作授权题：不当走过场的确认来勾
    expect(r.get('I certify that I am authorized to work in the U.S.')).toMatchObject({ status: 'unfilled', reason: 'needs your confirmation' });
    for (const id of ['#terms', '#sms', '#bg', '#privacy', '#auth']) expect($<HTMLInputElement>(id).checked).toBe(false);
    expect(document.querySelectorAll('input[type=radio]:checked')).toHaveLength(0);
  });

  it('with automatic agreement off, nothing is agreed and the reason says where to turn it on', async () => {
    const r = await run(false);
    expect(r.get('I have read and agree to the AI usage policy')).toMatchObject({
      status: 'unfilled',
      consent: 'acknowledge',
      reason: 'needs your confirmation (automatic agreement is off in Settings)',
    });
    expect($<HTMLInputElement>('#ai').checked).toBe(false);
    expect($<HTMLSelectElement>('#policy').value).toBe('');
  });

  it('agreeTo (my click in the panel) agrees to an arbitration question; an answered one is left alone', async () => {
    const r = await run(true);
    const arbitration = r.get('Agreement to Arbitrate');
    if (!arbitration) throw new Error('missing');
    expect(await agreeTo(arbitration.field)).toMatchObject({
      status: 'filled',
      value: 'I understand and agree to the terms of the Agreement to Arbitrate',
      consent: 'arbitration',
      match: { source: 'consent' },
    });
    expect(document.querySelector<HTMLInputElement>('input[name=arb]')?.checked).toBe(true);
    expect(await agreeTo(arbitration.field)).toMatchObject({ status: 'kept' });

    // 文本框没法“同意”
    const text = { el: document.createElement('input'), label: 'Type your name to acknowledge', kind: 'text', required: true } as const;
    expect(await agreeTo(text)).toMatchObject({ status: 'unfilled', reason: 'cannot agree to this kind of question: answer yourself' });
  });
});
