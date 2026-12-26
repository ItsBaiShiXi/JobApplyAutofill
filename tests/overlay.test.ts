// @vitest-environment jsdom
// 浮层里不依赖浏览器布局的部分：debug 高亮、显示的文字、投递记录。
// 浮层本身（popover、点击、滚动）在 e2e 的 overlay.spec.ts 里测。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectFields } from '@/lib/adapters/collect';
import type { FieldDescriptor } from '@/lib/adapters/types';
import type { FieldResult, FillReport } from '@/lib/fill/fillForm';
import { toFillRecord } from '@/lib/fill/record';
import { createHighlighter, highlightTarget } from '@/lib/overlay/highlight';
import { entryNotes, fieldTip, fillSummary, resultSections, resumeHint, resumeNote } from '@/lib/overlay/text';
import { MessageSchema } from '@/utils/messages';

function fields(html: string): Map<string, FieldDescriptor> {
  document.body.innerHTML = `<form>${html}</form>`;
  return new Map(collectFields(document.body).map((f) => [f.label, f]));
}

function get<K, V>(map: Map<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`missing ${String(key)}`);
  return value;
}

const FORM = `
  <label for="name">Name</label><input id="name" title="Your legal name">
  <div role="group" aria-labelledby="rl"><div id="rl">Resume/CV</div><label for="resume">Attach</label><input type="file" id="resume"></div>
  <fieldset><legend>Authorized?</legend>
    <label><input type="radio" name="a" value="1">Yes</label><label><input type="radio" name="a" value="0">No</label>
  </fieldset>
  <label id="g-label" for="gender">Gender</label>
  <div class="select__control"><div class="select__value-container"><input id="gender" role="combobox" aria-labelledby="g-label"></div></div>
`;

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  vi.useRealTimers();
});

describe('highlightTarget', () => {
  it('outlines the whole upload group, radio group and react-select control', () => {
    const f = fields(FORM);
    expect(highlightTarget(get(f, 'Name')).id).toBe('name');
    expect(highlightTarget(get(f, 'Attach')).getAttribute('role')).toBe('group'); // 通用 collectFields 读按钮上的字；Greenhouse adapter 会改成组的题目
    expect(highlightTarget(get(f, 'Authorized?')).tagName).toBe('FIELDSET');
    expect(highlightTarget(get(f, 'Gender')).className).toBe('select__control');
  });

  it('outlines the widget Select2 draws, not the hidden select', () => {
    const f = fields(`<label for="u">University</label>
      <select id="u" class="select2-hidden-accessible" aria-hidden="true"><option>A</option></select>
      <span class="select2 select2-container"></span>`);
    expect(highlightTarget(get(f, 'University')).className).toBe('select2 select2-container');
  });
});

describe('createHighlighter', () => {
  it('marks fields with their state and a tooltip, and restores the page on clear', () => {
    const f = fields(FORM);
    const highlighter = createHighlighter(document, setTimeout);
    highlighter.show([
      { field: get(f, 'Name'), state: 'filled', tip: 'Name\nfilled' },
      { field: get(f, 'Gender'), state: 'unfilled', tip: 'Gender\nnot filled' },
    ]);
    const name = document.getElementById('name');
    const control = document.querySelector('.select__control');
    expect(name?.getAttribute('data-autofill-state')).toBe('filled');
    expect(name?.title).toBe('Name\nfilled');
    expect(control?.getAttribute('data-autofill-state')).toBe('unfilled');
    expect(document.getElementById('apply-autofill-highlight')).not.toBeNull();

    // 再显示一次：旧的先清掉
    highlighter.show([{ field: get(f, 'Gender'), state: 'filled', tip: 'Gender' }]);
    expect(name?.hasAttribute('data-autofill-state')).toBe(false);
    expect(name?.title).toBe('Your legal name');

    highlighter.clear();
    expect(document.querySelectorAll('[data-autofill-state]')).toHaveLength(0);
    expect(control?.hasAttribute('title')).toBe(false);
    expect(name?.title).toBe('Your legal name');
  });

  it('flashes a field and stops after the last flash ends', () => {
    vi.useFakeTimers();
    const f = fields(FORM);
    const highlighter = createHighlighter(document, setTimeout);
    const name = document.getElementById('name');
    highlighter.flash(get(f, 'Name'));
    expect(name?.hasAttribute('data-autofill-flash')).toBe(true);
    vi.advanceTimersByTime(2000);
    highlighter.flash(get(f, 'Name')); // 连点：第一次的定时器不能提前收掉第二次
    vi.advanceTimersByTime(1000);
    expect(name?.hasAttribute('data-autofill-flash')).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(name?.hasAttribute('data-autofill-flash')).toBe(false);
  });

  it('remove() takes everything off the page', () => {
    const f = fields(FORM);
    const highlighter = createHighlighter(document, setTimeout);
    highlighter.show([{ field: get(f, 'Name'), state: 'kept', tip: 'Name' }]);
    highlighter.flash(get(f, 'Authorized?'));
    highlighter.remove();
    expect(document.querySelectorAll('[data-autofill-state], [data-autofill-flash]')).toHaveLength(0);
    expect(document.getElementById('apply-autofill-highlight')).toBeNull();
  });
});

const report = (fields: Partial<FieldResult>[], resume: FillReport['resume'] = { status: 'none' }): FillReport => ({
  resume,
  fields: fields.map((r, i) => ({
    field: { el: document.createElement('input'), label: `Q${i}`, kind: 'text', required: false },
    status: 'filled',
    ...r,
  })),
});

describe('overlay text', () => {
  it('explains the resume choice', () => {
    expect(resumeHint({ id: 'r', reason: 'title', matched: ['robotics', 'perception'] }, 2).text).toBe(
      'Matched: robotics, perception',
    );
    expect(resumeHint({ id: 'r', reason: 'default', matched: [] }, 2)).toMatchObject({ warn: false });
    expect(resumeHint(undefined, 2)).toMatchObject({ warn: true });
    expect(resumeHint(undefined, 0).text).toMatch(/No resume saved/);
  });

  it('summarizes a fill', () => {
    const r = report([{ status: 'filled' }, { status: 'filled' }, { status: 'kept' }, { status: 'unfilled' }]);
    expect(fillSummary(r)).toBe('Filled 2 · already had a value 1 · not filled 1');
    r.fields.push({ ...r.fields[0], status: 'filled', answered: true } as FieldResult);
    expect(fillSummary(r)).toBe('Filled 3 (1 from Claude) · already had a value 1 · not filled 1');
    expect(resumeNote({ status: 'uploaded', fileName: 'ada.pdf' })).toEqual({
      text: 'Resume uploaded: ada.pdf',
      warn: false,
    });
    expect(resumeNote({ status: 'unconfirmed', fileName: 'ada.pdf', reason: 'not shown' })?.warn).toBe(true);
    expect(resumeNote({ status: 'no-input' })?.warn).toBe(true);
    // 多步表单（Workday）：简历框只在其中一步，这一步没有不算问题
    expect(resumeNote({ status: 'no-input' }, true)).toBeUndefined();
    expect(resumeNote({ status: 'none' }, true)?.warn).toBe(true);
  });

  it('says how many work experience / education blocks Fill added, and which entries got none', () => {
    expect(entryNotes(undefined)).toEqual([]);
    expect(
      entryNotes([
        { section: 'Work Experience', added: 1, missing: 0 },
        { section: 'Education', added: 2, missing: 0 },
        { section: 'Work Experience', added: 1, missing: 2, reason: 'the page did not add a block' },
        { section: 'Education', added: 0, missing: 1, reason: 'no Add button' },
        { section: 'Education', added: 0, missing: 1 },
      ]),
    ).toEqual([
      { text: 'Work Experience: added 1 block from your profile', warn: false },
      { text: 'Education: added 2 blocks from your profile', warn: false },
      { text: 'Work Experience: added 1 block from your profile; 2 more in your profile have no block (the page did not add a block)', warn: true },
      { text: 'Education: 1 more in your profile has no block (no Add button)', warn: true },
      { text: 'Education: 1 more in your profile has no block', warn: true },
    ]);
  });

  it('lists what was not filled, what the page changed and we wrote back, and sensitive answers', () => {
    const r = report([
      { status: 'filled', value: 'Ada' },
      { status: 'unfilled', reason: 'salary: fill in yourself' },
      { status: 'filled', value: 'Ada Lovelace', restored: true },
      { status: 'filled', value: 'Yes', sensitive: 'work_auth' },
      { status: 'kept', value: 'Addy' },
    ]);
    const sections = resultSections(r).map((s) => [s.title, s.results.map((x) => `${x.field.label}: ${s.detail(x)}`)]);
    expect(sections).toEqual([
      ['Not filled', ['Q1: salary: fill in yourself']],
      ['Changed by the page after reading your resume, written back', ['Q2: Ada Lovelace']],
      ['Sensitive answers: check them', ['Q3: Yes']],
    ]);
    // 空的列表不显示
    expect(resultSections(report([{ status: 'filled', value: 'Ada' }]))).toEqual([]);
  });

  it('lists the answers taken from my saved answers; sensitive ones stay in the sensitive list', () => {
    const fromLibrary = { key: 'answers:which office', source: 'answers' } as const;
    const r = report([
      { status: 'filled', value: 'Remote', match: fromLibrary },
      { status: 'filled', value: 'No', match: fromLibrary, sensitive: 'background' },
      { status: 'filled', value: 'Ada', match: { key: 'personal.firstName', source: 'rule' } },
      { status: 'unfilled', match: fromLibrary, reason: 'no such option' },
    ]);
    const sections = resultSections(r).map((s) => [s.title, s.results.map((x) => `${x.field.label}: ${s.detail(x)}`)]);
    expect(sections).toEqual([
      ['Not filled', ['Q3: no such option']],
      ['From your saved answers', ['Q0: Remote']],
      ['Sensitive answers: check them', ['Q1: No']],
    ]);
  });

  it('lists agreed consent questions; arbitration still waiting for me is not in Not filled (it has its own block)', () => {
    const agreed = { key: 'consent:agree', source: 'consent' } as const;
    const r = report([
      { status: 'filled', value: 'checked', match: agreed, consent: 'acknowledge' },
      { status: 'unfilled', consent: 'arbitration', reason: 'arbitration agreement: agree in this panel if you accept it' },
      { status: 'filled', value: 'I agree', match: agreed, consent: 'arbitration' },
      { status: 'unfilled', consent: 'choice', reason: 'your choice: answer yourself' },
      { status: 'kept', value: 'checked', consent: 'acknowledge' },
    ]);
    const sections = resultSections(r).map((s) => [s.title, s.results.map((x) => `${x.field.label}: ${s.detail(x)}`)]);
    expect(sections).toEqual([
      ['Not filled', ['Q3: your choice: answer yourself']],
      ['Agreed: check them', ['Q0: checked', 'Q2: I agree']],
    ]);
    // 仲裁题没同意也算在“not filled”的数里
    expect(fillSummary(r)).toBe('Filled 2 · already had a value 1 · not filled 2');
  });

  it('tooltips say the state in words, not only by color', () => {
    expect(fieldTip('Email', 'filled', { key: 'personal.email' })).toBe('Email\n[autofill] filled · personal.email');
    expect(fieldTip('', 'unfilled', { reason: 'no answer in profile' })).toBe(
      '(no label)\n[autofill] not filled · no answer in profile',
    );
  });
});

describe('toFillRecord', () => {
  it('counts answered fields and lists the unfilled ones, in a shape the background accepts', () => {
    const r = report([
      { status: 'filled' },
      { status: 'kept' },
      { status: 'unfilled', field: { el: document.createElement('input'), label: 'Salary?', kind: 'text', required: true } },
    ]);
    const record = toFillRecord(r, {
      url: 'https://job-boards.greenhouse.io/acme/jobs/1',
      ats: 'greenhouse',
      meta: { company: 'Acme', title: 'Engineer', jdText: 'long text' },
      resumeId: 'resume-default',
    });
    expect(record).toEqual({
      url: 'https://job-boards.greenhouse.io/acme/jobs/1',
      company: 'Acme',
      title: 'Engineer',
      ats: 'greenhouse',
      resumeId: 'resume-default',
      filledFields: 2,
      unfilledLabels: ['Salary?'],
      llmAnswers: [],
      status: 'filled',
    });
    expect(MessageSchema.safeParse({ type: 'recordFill', record }).success).toBe(true);
  });

  it('says which step of a multi-step form it was', () => {
    const job = { url: 'https://acme.wd5.myworkdayjobs.com/careers/job/SWE_R1', ats: 'workday', meta: { company: 'Acme', title: 'SWE' }, resumeId: '' };
    const record = toFillRecord(report([{ status: 'filled' }]), { ...job, step: 'My Experience' });
    expect(record.step).toBe('My Experience');
    expect(MessageSchema.safeParse({ type: 'recordFill', record }).success).toBe(true);
    expect(toFillRecord(report([{ status: 'filled' }]), job)).not.toHaveProperty('step');
  });


  it('keeps the Claude answers I applied, with confidence as a number', () => {
    const record = toFillRecord(
      report([{ status: 'filled', answered: true }]),
      { url: 'https://job-boards.greenhouse.io/acme/jobs/1', ats: 'greenhouse', meta: { company: 'Acme', title: 'Engineer' }, resumeId: '' },
      [
        { question: 'Why Acme?', answer: 'Robots.', type: 'why_company', confidence: 'medium', edited: true },
        { question: 'Felony?', answer: 'No', type: 'sensitive', confidence: 'high', edited: false },
      ],
    );
    expect(record.llmAnswers).toEqual([
      { question: 'Why Acme?', answer: 'Robots.', type: 'why_company', confidence: 0.6, edited: true },
      { question: 'Felony?', answer: 'No', type: 'sensitive', confidence: 0.9, edited: false },
    ]);
    expect(MessageSchema.safeParse({ type: 'recordFill', record }).success).toBe(true);
  });
});
