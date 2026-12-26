// @vitest-environment jsdom
// 记下我自己填的答案，content script 这边（lib/learn/learn.ts）：点 Next / Submit 时哪些题记下来等我确认、
// 哪些算规则填错的问题、哪些不记（敏感题、同意类、薪资、和这家公司有关的、经历块、勾选框）。
// 存进扩展 IndexedDB、background 收消息在 learned.test.ts；真的在页面上打字、点 Submit、在 side panel 里存进答案库在 e2e 的 pages.spec.ts 里测。
import { afterEach, describe, expect, it } from 'vitest';
import type { FieldDescriptor } from '@/lib/adapters/types';
import type { FieldResult, FillReport } from '@/lib/fill/fillForm';
import { answersToLearn, CORRECTED_REASON, MAX_LEARNED, type LearnedInput } from '@/lib/learn/learn';
import { consultsAnswers } from '@/lib/mapping/fieldMatcher';
import { answerKey } from '@/lib/mapping/rules';
import type { Profile } from '@/utils/profile';
import { testProfile } from './testProfile';

afterEach(() => {
  document.body.replaceChildren();
});

const JOB = { company: 'Acme', title: 'Software Engineer' };
const FAVORITE = 'What is your favorite programming language?';

/** 页面上的一道文本题，值是我现在填的 */
function text(label: string, value = '', extra: Partial<FieldDescriptor> = {}): FieldDescriptor {
  const el = document.createElement(extra.kind === 'textarea' ? 'textarea' : 'input');
  el.value = value;
  document.body.append(el);
  return { el, label, kind: 'text', required: false, ...extra };
}

const result = (field: FieldDescriptor, r: Omit<FieldResult, 'field'>): FieldResult => ({ field, ...r });
const report = (...fields: FieldResult[]): FillReport => ({ resume: { status: 'none' }, fields });

function learn(fields: FieldDescriptor[], fill?: FillReport, profile: Profile = testProfile()) {
  return answersToLearn({ fields, report: fill, profile, job: JOB });
}

const typed = (label: string, answer: string): LearnedInput => ({ label, answer, how: 'typed' });
const noGitHub = testProfile((x) => (x.links = { ...x.links, github: '' }));

describe('consultsAnswers', () => {
  const p = testProfile();
  it('is true for questions Fill would look up in my saved answers', () => {
    expect(consultsAnswers({ label: FAVORITE, kind: 'text' }, p)).toBe(true);
    expect(consultsAnswers({ label: 'Shirt size', kind: 'combobox' }, p)).toBe(true);
    // 规则认得，但 profile 里没有值：Fill 会查答案库
    expect(consultsAnswers({ label: 'GitHub', kind: 'text' }, noGitHub)).toBe(true);
    expect(consultsAnswers({ label: 'GitHub', kind: 'text' }, p)).toBe(false);
  });

  it('is false where a saved answer would never be used', () => {
    expect(consultsAnswers({ label: 'First name', kind: 'text' }, p)).toBe(false); // 规则有值
    expect(consultsAnswers({ label: 'Anything', kind: 'text', autocomplete: 'given-name' }, p)).toBe(false);
    expect(consultsAnswers({ label: 'Anything', kind: 'text', profileKey: 'personal.email' }, p)).toBe(false);
    expect(consultsAnswers({ label: 'Preferred name', kind: 'text', autocomplete: 'given-name' }, p)).toBe(false); // 拿不准
    expect(consultsAnswers({ label: 'What are your salary expectations?', kind: 'text' }, p)).toBe(false);
    expect(consultsAnswers({ label: 'I have read and agree to the privacy policy', kind: 'select' }, p)).toBe(false);
    expect(consultsAnswers({ label: 'Resume', kind: 'file' }, p)).toBe(false);
    expect(consultsAnswers({ label: 'I want texts', kind: 'checkbox' }, p)).toBe(false);
    expect(consultsAnswers({ label: 'Which languages?', kind: 'combobox', multiple: true }, p)).toBe(false);
    expect(consultsAnswers({ label: ' * ', kind: 'text' }, p)).toBe(false);
  });
});

describe('answersToLearn: the page without Fill', () => {
  it('keeps what I typed for questions Fill has no answer for, and nothing else', () => {
    const fields = [
      text(FAVORITE, '  TypeScript '),
      text('GitHub', 'https://github.com/addie'), // 规则认得，profile 里没有
      text('First name', 'Ada'), // 规则有值：Fill 会填，答案库用不上
      text('Shirt size', ''), // 没填
      text('Resume', 'x', { kind: 'file' }),
    ];
    expect(learn(fields, undefined, noGitHub)).toEqual({
      answers: [typed(FAVORITE, 'TypeScript'), typed('GitHub', 'https://github.com/addie')],
      corrections: [],
    });
  });

  it('skips sensitive, salary and company questions, Workday blocks, checkboxes and multi-selects', () => {
    const fields = [
      text('Have you ever been convicted of a felony?', 'No'),
      text('What is your gender identity?', 'Woman'),
      text('What are your salary expectations?', '150000'),
      text('Why do you want to work at Acme?', 'Because'),
      text('Why this Software Engineer role?', 'Because'),
      text('Job title', 'Engineer', { entry: { list: 'experience', block: document.body, slot: 'title' } }),
      text('Languages', 'Go', { multiple: true }),
    ];
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    document.body.append(box);
    fields.push({ el: box, label: 'Subscribe to job alerts', kind: 'checkbox', required: false });
    expect(learn(fields)).toEqual({ answers: [], corrections: [] });
  });

  it('a saved answer I typed again is not kept; a different one replaces it', () => {
    const saved = testProfile((x) => (x.answers = { [answerKey(FAVORITE)]: 'TypeScript' }));
    expect(learn([text(FAVORITE, ' TypeScript')], undefined, saved)).toEqual({ answers: [], corrections: [] });
    expect(learn([text(FAVORITE, 'Rust')], undefined, saved).answers).toEqual([
      { label: FAVORITE, answer: 'Rust', how: 'corrected', was: 'TypeScript' },
    ]);
  });

  it('keeps one answer per question and at most MAX_LEARNED', () => {
    const many = Array.from({ length: MAX_LEARNED + 5 }, (_, i) => text(`Question number ${i}?`, `answer ${i}`));
    const fields = [text(FAVORITE, 'TypeScript'), text(FAVORITE, 'Rust'), ...many];
    const { answers } = learn(fields);
    expect(answers).toHaveLength(MAX_LEARNED);
    expect(answers[0]).toEqual(typed(FAVORITE, 'TypeScript'));
    // 有说明文字的连说明一起：和答案库的 key 一样
    const described = learn([text('CONFLICT OF INTEREST', 'No', { description: 'Have you worked for us before?' })]);
    expect(described.answers).toEqual([{ ...typed('CONFLICT OF INTEREST', 'No'), description: 'Have you worked for us before?' }]);
  });
});

describe('answersToLearn: after Fill', () => {
  it('keeps answers Fill left empty, and the ones the page already had that I changed', () => {
    const left = text(FAVORITE, 'TypeScript');
    const had = text('Shirt size', 'M');
    const untouched = text('What is your favorite editor?', 'Vim');
    const fill = report(
      result(left, { status: 'unfilled', reason: 'no answer' }),
      result(had, { status: 'kept', value: 'L' }),
      result(untouched, { status: 'kept', value: 'Vim' }),
    );
    expect(learn([left, had, untouched], fill).answers).toEqual([typed(FAVORITE, 'TypeScript'), typed('Shirt size', 'M')]);
  });

  it('a saved or Claude answer I changed replaces it; one I left alone is not kept', () => {
    const saved = text(FAVORITE, 'Rust');
    const claude = text('Tell us about a project you are proud of', 'The engine', { kind: 'textarea' });
    const same = text('What is your favorite editor?', 'Vim  and\n Emacs');
    const fill = report(
      result(saved, { status: 'filled', value: 'TypeScript', match: { key: `answers:${answerKey(FAVORITE)}`, source: 'answers' } }),
      result(claude, { status: 'filled', value: 'A compiler', answered: true }),
      result(same, { status: 'filled', value: 'Vim and Emacs', match: { key: 'answers:x', source: 'answers' } }),
    );
    expect(learn([saved, claude, same], fill)).toEqual({
      answers: [
        { label: FAVORITE, answer: 'Rust', how: 'corrected', was: 'TypeScript' },
        { label: 'Tell us about a project you are proud of', answer: 'The engine', how: 'corrected', was: 'A compiler' },
      ],
      corrections: [],
    });
  });

  it('a rule or profile answer I changed is a problem to fix, not an answer to save', () => {
    const city = text('City', 'Oakland');
    const long = text('Current company', 'y'.repeat(300));
    const fill = report(
      result(city, { status: 'filled', value: 'San Francisco', match: { key: 'personal.location.city', source: 'rule' } }),
      result(long, { status: 'filled', value: 'x'.repeat(250), match: { key: 'personal.email', source: 'adapter' } }),
    );
    expect(learn([city, long], fill)).toEqual({
      answers: [],
      corrections: [
        { label: 'City', reason: CORRECTED_REASON, kind: 'corrected', detail: 'Fill wrote "San Francisco"; you changed it to "Oakland"' },
        {
          label: 'Current company',
          reason: CORRECTED_REASON,
          kind: 'corrected',
          detail: `Fill wrote "${'x'.repeat(200)}…"; you changed it to "${'y'.repeat(200)}…"`,
        },
      ],
    });
  });

  it('a sensitive answer from my saved answers that I changed is not kept', () => {
    const crime = text('Have you ever been convicted of a crime?', 'No');
    const fill = report(result(crime, { status: 'filled', value: 'Prefer not to say', match: { key: 'answers:x', source: 'answers' } }));
    expect(learn([crime], fill)).toEqual({ answers: [], corrections: [] });
  });

  it('a question that showed up after Fill counts like one without Fill', () => {
    const before = text(FAVORITE, 'TypeScript');
    const later = text('What is your favorite editor?', 'Vim');
    const firstName = text('First name', 'Ada');
    const fill = report(result(before, { status: 'unfilled' }));
    expect(learn([before, later, firstName], fill).answers).toEqual([
      typed(FAVORITE, 'TypeScript'),
      typed('What is your favorite editor?', 'Vim'),
    ]);
  });
});
