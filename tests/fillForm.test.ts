// @vitest-environment jsdom
// 填表主流程在 jsdom 里的部分：普通输入框、原生 select、radio、单个 checkbox、已有值不动、
// 没填的原因、第二遍才出现的题、填的过程中被拿掉的题、简历的几种情况。
// react-select 和真正的文件上传（jsdom 没有 DataTransfer）在 e2e 的 overlay.spec.ts 里测。
import { afterEach, describe, expect, it } from 'vitest';
import { collectFields } from '@/lib/adapters/collect';
import type { AtsAdapter } from '@/lib/adapters/types';
import { fillForm, type FieldResult } from '@/lib/fill/fillForm';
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
      reason: 'needs your confirmation',
    });
    expect(results.get('Favorite color')).toMatchObject({ status: 'unfilled', reason: 'no answer in profile' });
    expect(results.get('Resume/CV')).toMatchObject({ status: 'unfilled', reason: 'no resume chosen' });
    expect(report.resume).toEqual({ status: 'none' });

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
