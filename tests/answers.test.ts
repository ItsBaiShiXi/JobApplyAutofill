// @vitest-environment jsdom
// Review 的 content script 一侧（lib/fill/answers.ts）：Fill 之后哪些题问 Claude、带上哪些选项；
// 我确认过的答案怎么写进页面（选择题只认选项原文，日期按格式写，单个勾选框按 Yes / No）；哪些存进答案库。
import { afterEach, describe, expect, it } from 'vitest';
import { collectFields } from '@/lib/adapters/collect';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { FillError } from '@/lib/engine/fillError';
import { questionsToAsk, whyNotSaved, writeAnswer } from '@/lib/fill/answers';
import type { FieldResult } from '@/lib/fill/fillForm';

function form(html: string): FieldDescriptor[] {
  document.body.innerHTML = `<form>${html}</form>`;
  return collectFields(document.body);
}

function byLabel(fields: FieldDescriptor[], label: string): FieldDescriptor {
  const field = fields.find((f) => f.label === label);
  if (!field) throw new Error(`missing ${label}`);
  return field;
}

const unfilled = (fields: FieldDescriptor[]): FieldResult[] => fields.map((field) => ({ field, status: 'unfilled' }));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('questionsToAsk', () => {
  const PAGE = `
    <label for="why">Why do you want to work at Acme?</label><textarea id="why" required aria-describedby="why-hint"></textarea>
    <p id="why-hint">Two or three sentences.</p>
    <label for="twitter">Twitter handle</label><input id="twitter">
    <label for="office">Preferred office</label>
    <select id="office"><option value="">Select...</option><option>New York</option><option>Remote</option></select>
    <label for="salary">What are your salary expectations?</label><input id="salary" required>
    <input type="checkbox" id="terms" required><label for="terms">I have read and agree to the arbitration agreement</label>
    <input type="checkbox" id="alerts"><label for="alerts">Send me job alerts</label>
    <input type="checkbox" id="license" required><label for="license">I hold a valid driver's license</label>
    <fieldset><legend>Are you open to hybrid work?</legend>
      <label><input type="radio" name="h" value="y">Yes</label><label><input type="radio" name="h" value="n">No</label>
    </fieldset>
    <fieldset><legend>Which languages do you speak?</legend>
      <label><input type="checkbox" name="l">English</label><label><input type="checkbox" name="l">French</label>
    </fieldset>
    <fieldset><legend>Have you ever been convicted of a felony?</legend>
      <label><input type="radio" name="f" value="y">Yes</label><label><input type="radio" name="f" value="n">No</label>
    </fieldset>
    <label for="cv">Cover letter</label><input type="file" id="cv" required>
    <label for="start">Earliest start date</label><input type="date" id="start" required>
    <label for="name">First name</label><input id="name" required>
  `;

  it('asks the required free-text questions and the unmatched choice questions; never consent, salary, multi-select or files', async () => {
    const fields = form(PAGE);
    const results = unfilled(fields);
    // 规则填了的题不问
    const name = results.find((r) => r.field.label === 'First name');
    if (name) name.status = 'filled';

    const asked = await questionsToAsk(results);
    expect(asked.map((p) => [p.question.id, p.question.label])).toEqual([
      ['q0', 'Why do you want to work at Acme?'],
      ['q1', 'Preferred office'],
      ['q2', "I hold a valid driver's license"],
      ['q3', 'Are you open to hybrid work?'],
      ['q4', 'Have you ever been convicted of a felony?'],
      ['q5', 'Earliest start date'],
    ]);
    expect(asked.map((p) => p.question)).toEqual([
      { id: 'q0', label: 'Why do you want to work at Acme?', description: 'Two or three sentences.', kind: 'textarea', required: true },
      { id: 'q1', label: 'Preferred office', kind: 'select', required: false, options: ['New York', 'Remote'] },
      { id: 'q2', label: "I hold a valid driver's license", kind: 'checkbox', required: true, options: ['Yes', 'No'] },
      { id: 'q3', label: 'Are you open to hybrid work?', kind: 'radio', required: false, options: ['Yes', 'No'] },
      { id: 'q4', label: 'Have you ever been convicted of a felony?', kind: 'radio', required: false, options: ['Yes', 'No'] },
      { id: 'q5', label: 'Earliest start date', kind: 'date', required: true },
    ]);
    expect(asked[1]?.field).toBe(byLabel(fields, 'Preferred office'));
  });

  it('skips a dropdown with no real options and a combobox that only has options after typing', async () => {
    const fields = form(`
      <label for="team">Team</label><select id="team"><option value="">Select...</option></select>
      <label for="city">City</label><input id="city" role="combobox" aria-controls="city-list" required>
    `);
    expect(await questionsToAsk(unfilled(fields))).toEqual([]);
  });

  it('never asks about a question inside a work experience / education block (Workday): only the profile fills those', async () => {
    const [field] = form('<label for="t">Job Title</label><input id="t" required>');
    if (!field) throw new Error('no field');
    const block = document.createElement('div');
    const inBlock: FieldDescriptor = { ...field, label: 'Work Experience 2: Job Title', entry: { list: 'experience', block, slot: 'title' } };
    expect(await questionsToAsk(unfilled([inBlock]))).toEqual([]);
    expect(await questionsToAsk(unfilled([field]))).toHaveLength(1);
  });

  it('cuts very long labels and option lists to what the background accepts', async () => {
    const options = Array.from({ length: 301 }, (_, i) => `<option>Country ${i}</option>`).join('');
    const fields = form(`
      <label for="long">${'Tell us about yourself. '.repeat(100)}</label><textarea id="long" required></textarea>
      <label for="country">Country</label><select id="country">${options}</select>
    `);
    const asked = await questionsToAsk(unfilled(fields));
    expect(asked).toHaveLength(1); // 300 个以上的选项不发
    expect(asked[0]?.question.label.length).toBe(2000);
  });
});

describe('writeAnswer', () => {
  const PAGE = `
    <label for="why">Why us?</label><textarea id="why"></textarea>
    <label for="office">Office</label>
    <select id="office"><option value="">Select...</option><option value="ny">New York</option><option value="sf">San Francisco</option></select>
    <fieldset><legend>Hybrid?</legend>
      <label><input type="radio" name="h" value="y">Yes</label><label><input type="radio" name="h" value="n">No</label>
    </fieldset>
    <fieldset><legend>Work style</legend>
      <label><input type="radio" name="w">Fully remote</label><label><input type="radio" name="w">Hybrid, 3 days in office</label>
    </fieldset>
    <label for="start">Start date</label><input type="date" id="start">
    <label for="license">I hold a valid driver's license</label><input type="checkbox" id="license" checked>
    <label for="cv">CV</label><input type="file" id="cv">
  `;
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  it('text, dropdown (option text only), radio, date and a single checkbox', async () => {
    const f = form(PAGE);
    expect(await writeAnswer(byLabel(f, 'Why us?'), '  Because robots.  ')).toBe('Because robots.');
    expect(el<HTMLTextAreaElement>('why').value).toBe('Because robots.');

    expect(await writeAnswer(byLabel(f, 'Office'), 'san francisco')).toBe('San Francisco');
    expect(el<HTMLSelectElement>('office').value).toBe('sf');

    expect(await writeAnswer(byLabel(f, 'Hybrid?'), 'No')).toBe('No');
    expect(document.querySelector<HTMLInputElement>('input[value=n]')?.checked).toBe(true);

    expect(await writeAnswer(byLabel(f, 'Start date'), 'January 4, 2027')).toBe('2027-01-04');
    expect(el<HTMLInputElement>('start').value).toBe('2027-01-04');

    expect(await writeAnswer(byLabel(f, "I hold a valid driver's license"), 'No')).toBe('unchecked');
    expect(el<HTMLInputElement>('license').checked).toBe(false);
  });

  it('a date in month / year boxes (Workday)', async () => {
    document.body.innerHTML = `
      <div role="group" id="grad"><input role="spinbutton" aria-label="Month"><input role="spinbutton" aria-label="Year"></div>`;
    const field: FieldDescriptor = { el: el('grad'), label: 'Expected graduation', kind: 'date', required: true };
    expect(await writeAnswer(field, '05/2027')).toBe('05/2027');
    expect(Array.from(document.querySelectorAll('input'), (i) => i.value)).toEqual(['5', '2027']);
    await expect(writeAnswer(field, 'next spring')).rejects.toThrow('"next spring" is not a date');
  });

  it.each([
    ['Office', 'Oakland', /no single option matches/],
    ['Office', 'Francisco', /no single option matches/], // 只有部分单词对得上也不算：只认选项原文
    ['Hybrid?', 'yes please', /no option is "yes please"/],
    ['Work style', 'Hybrid', /no option is "Hybrid"/],
    ['Hybrid?', 'Maybe', /no option is "Maybe"/],
    ['Start date', 'Spring 2027', /not a full date/],
    ["I hold a valid driver's license", 'Sometimes', /answer Yes or No/],
    ['CV', 'resume.pdf', /file upload/],
    ['Why us?', '   ', /the answer is empty/],
  ])('refuses %s = %j: nothing guessed', async (label, answer, why) => {
    const f = form(PAGE);
    await expect(writeAnswer(byLabel(f, label), answer)).rejects.toThrow(FillError);
    await expect(writeAnswer(byLabel(f, label), answer)).rejects.toThrow(why);
    expect(el<HTMLSelectElement>('office').value).toBe('');
    expect(document.querySelector<HTMLInputElement>('input[name=h]:checked')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[name=w]:checked')).toBeNull();
    expect(el<HTMLInputElement>('start').value).toBe('');
  });
});

describe('whyNotSaved: what goes into the saved answers', () => {
  const JOB = { company: 'Acme', title: 'Robotics Engineer' };
  const q = (label: string, kind: FieldDescriptor['kind'] = 'text', description?: string): FieldDescriptor => ({
    el: document.createElement('input'),
    label,
    kind,
    required: true,
    ...(description ? { description } : {}),
  });

  it('a question that names this company only in its description is not saved', () => {
    const header = (description: string) => q('CONFLICT OF INTEREST', 'radio', description);
    expect(whyNotSaved(header('Have you had oversight of Acme’s business?'), 'other', JOB)).toBe('it is about this company or role');
    expect(whyNotSaved(header('Have you worked for the U.S. government?'), 'other', JOB)).toBeUndefined();
  });

  it.each([
    ['Which office would you prefer?', 'text', 'other', JOB],
    ['Have you ever been convicted of a felony?', 'radio', 'other', JOB], // 敏感题也存：下次只按选项原文填，列在敏感那组
    ['Have you worked at Acmetech before?', 'text', 'other', JOB], // 公司名得是整个词
    ['Are you a robot?', 'text', 'other', { company: 'A', title: '' }], // 一个字母的公司名不算
  ] as const)('saves %j', (label, kind, type, job) => {
    expect(whyNotSaved(q(label, kind), type, job)).toBeUndefined();
  });

  it.each([
    ['Why do you want to work here?', 'textarea', 'why_company', 'it is about this company or role'],
    ['What draws you to this position?', 'textarea', 'why_role', 'it is about this company or role'],
    ['What excites you about ACME?', 'textarea', 'other', 'it is about this company or role'],
    ['Why are you a fit for the Robotics Engineer role?', 'textarea', 'other', 'it is about this company or role'],
    ['I hold a valid driver\'s license', 'checkbox', 'other', 'checkboxes are not saved'],
    ['I have read and agree to the arbitration agreement', 'radio', 'other', 'not a question to reuse'],
    ['What are your salary expectations?', 'text', 'other', 'not a question to reuse'],
    ['   ', 'text', 'other', 'not a question to reuse'],
  ] as const)('does not save %j', (label, kind, type, why) => {
    expect(whyNotSaved(q(label, kind), type, JOB)).toBe(why);
  });
});
