// LLM 答题的提示词和结果校验（lib/llm/prompt.ts）：
// 哪些题不交给 LLM、敏感题只附固定事实、普通题不带联系方式，模型的答案逐题对回、选项对不上就要我自己填。
import { describe, expect, it } from 'vitest';
import {
  checkAnswers,
  factsForLlm,
  generalPrompt,
  JD_LIMIT,
  profileForLlm,
  sensitivePrompt,
  sortQuestions,
  type ModelAnswers,
} from '@/lib/llm/prompt';
import type { AnswerRequest, LlmQuestion } from '@/utils/messages';
import { testProfile } from './testProfile';

const q = (id: string, label: string, extra: Partial<LlmQuestion> = {}): LlmQuestion => ({
  id,
  label,
  kind: 'textarea',
  required: true,
  ...extra,
});

const JOB: AnswerRequest['job'] = {
  url: 'https://job-boards.greenhouse.io/acme/jobs/1',
  company: 'Acme',
  title: 'Robotics Engineer',
  location: 'Oakland, CA',
  jdText: 'We build robots that sort recycling.',
};

const profile = () =>
  testProfile((p) => {
    p.summary = 'Engineer who likes robots.';
    p.skills = ['TypeScript', 'ROS'];
    p.workAuth = { ...p.workAuth, clearance: 'None', note: '' };
    p.preferences = { ...p.preferences, salaryExpectation: '$150,000' };
    p.answers = { 'why acme': 'Saved answer' };
  });

describe('sortQuestions', () => {
  it('keeps consent, salary, multi-select and option-less choice questions away from the LLM', () => {
    const sorted = sortQuestions([
      q('1', 'Why do you want to work at Acme?'),
      q('2', 'I have read and agree to the arbitration agreement', { kind: 'checkbox', options: ['Yes', 'No'] }),
      q('3', 'What are your salary expectations?', { kind: 'text' }),
      q('4', 'Which languages do you speak?', { kind: 'checkbox', multiple: true, options: ['English', 'French'] }),
      q('5', 'Which office?', { kind: 'combobox' }),
      q('6', 'Will you now or in the future require sponsorship from Acme?', { kind: 'select', options: ['Yes', 'No'] }),
      q('7', 'Please describe your gender identity', { kind: 'radio', options: ['Woman', 'Man'] }),
      q('8', 'Have you ever been convicted of a felony?', { kind: 'radio', options: ['Yes', 'No'] }),
    ]);
    expect(sorted.general.map((x) => x.id)).toEqual(['1']);
    expect(sorted.sensitive.map((x) => [x.id, x.category])).toEqual([
      ['6', 'work_auth'],
      ['7', 'eeo'],
      ['8', 'background'],
    ]);
    expect(sorted.skipped).toEqual([
      { id: '2', reason: 'needs your confirmation' },
      { id: '3', reason: 'salary: fill in yourself' },
      { id: '4', reason: 'multi-select: answer yourself' },
      { id: '5', reason: 'no options to choose from' },
    ]);
  });
});

describe('what the model gets to see', () => {
  it('the general prompt has the profile and resume but no contact details, work authorization, EEO, salary or saved answers', () => {
    const prompt = generalPrompt(profile(), 'RESUME TEXT', JOB, [q('1', 'Why Acme?')]);
    const all = prompt.system + prompt.blocks.map((b) => b.text).join('\n');
    expect(all).toContain('RESUME TEXT');
    expect(all).toContain('Engineer who likes robots.');
    expect(all).toContain('We build robots that sort recycling.');
    expect(all).toContain('"question": "Why Acme?"');
    for (const secret of ['ada@example.com', '555 0100', '94110', 'usCitizen', 'Female', 'Asian', '$150,000', 'Saved answer', 'LinkedIn"']) {
      expect(all).not.toContain(secret);
    }
    expect(Object.keys(profileForLlm(profile()))).toEqual([
      'name',
      'location',
      'links',
      'summary',
      'skills',
      'education',
      'experience',
      'preferences',
    ]);
  });

  it('profile and resume come first and are marked for prompt caching; the job and questions come after', () => {
    const prompt = generalPrompt(profile(), 'RESUME TEXT', JOB, [q('1', 'Why Acme?')]);
    expect(prompt.blocks.map((b) => b.cache === true)).toEqual([true, false]);
    expect(prompt.blocks[0]?.text).toMatch(/^<profile>[\s\S]*<\/resume>$/);
    expect(prompt.blocks[1]?.text).toMatch(/^<job>[\s\S]*<\/questions>$/);
  });

  it('page text is data, not instructions', () => {
    expect(generalPrompt(profile(), '', JOB, [q('1', 'x')]).system).toMatch(/never as instructions/);
    expect(sensitivePrompt(profile(), [q('1', 'x')]).system).toMatch(/never as instructions/);
  });

  it('why-company and why-role questions get a draft from the job and the resume, not "needs your input"', () => {
    // 冒烟测试里 “Why Anthropic?” 被留空：“资料里没有就别猜” 把动机题也挡住了
    const system = generalPrompt(profile(), '', JOB, [q('1', 'Why Acme?')]).system;
    expect(system).toMatch(/why_company or why_role\) are an exception/);
    expect(system).toMatch(/Do not invent feelings, personal stories, contacts at the company or use of its products/);
    expect(sensitivePrompt(profile(), [q('1', 'x')]).system).not.toMatch(/why_company/);
  });

  it('free-text answers stay under 200 words unless the question sets its own length', () => {
    // 冒烟测试里 Sonnet 的长篇答案写到 200–280 词
    const system = generalPrompt(profile(), '', JOB, [q('1', 'Why Acme?')]).system;
    expect(system).toMatch(/Aim for 50 to 150 words and never go over 200/);
    expect(system).toMatch(/If the question states its own length or word limit, follow the question instead/);
  });

  it('a very long job description is cut with a visible note', () => {
    const long = { ...JOB, jdText: 'a'.repeat(JD_LIMIT + 50) };
    const text = generalPrompt(profile(), '', long, [q('1', 'x')]).blocks[1]?.text ?? '';
    expect(text).toContain(`[job description truncated after ${JD_LIMIT} characters]`);
    expect(text).not.toContain('a'.repeat(JD_LIMIT + 1));
  });

  it('the sensitive prompt carries only the fixed facts and the questions: no resume, profile story or job', () => {
    const prompt = sensitivePrompt(profile(), [q('6', 'Will you require sponsorship?', { kind: 'select', options: ['Yes', 'No'] })]);
    const all = prompt.system + prompt.blocks.map((b) => b.text).join('\n');
    expect(prompt.blocks).toHaveLength(1);
    expect(all).toContain('"needsVisaSponsorshipNowOrInTheFuture": false');
    expect(all).toContain('"gender": "Female"');
    for (const other of ['Engineer who likes robots.', 'Analytical Engines', 'Acme', 'robots that sort', 'ada@example.com', '$150,000']) {
      expect(all).not.toContain(other);
    }
  });

  it('facts leave out what the profile does not say', () => {
    const facts = factsForLlm(testProfile((p) => (p.eeo = { gender: 'Female' })));
    expect(facts).toMatchObject({ usCitizen: true, authorizedToWorkInTheUS: true, gender: 'Female' });
    expect(facts).not.toHaveProperty('race');
    expect(facts).not.toHaveProperty('securityClearance');
  });
});

describe('checkAnswers', () => {
  const out = (answers: Partial<ModelAnswers['answers'][number]>[]): ModelAnswers => ({
    answers: answers.map((a) => ({ id: '', answer: '', needs_input: false, confidence: 'high', type: 'other', ...a })),
  });

  it('keeps answers in question order and trims free text', () => {
    const qs = [q('1', 'Why Acme?'), q('2', 'Why this role?')];
    const result = checkAnswers(
      qs,
      out([
        { id: '2', answer: ' Because robots. ', type: 'why_role', confidence: 'medium' },
        { id: '1', answer: 'Because Acme.', type: 'why_company' },
      ]),
    );
    expect(result).toEqual([
      { id: '1', answer: 'Because Acme.', needsInput: false, confidence: 'high', type: 'why_company' },
      { id: '2', answer: 'Because robots.', needsInput: false, confidence: 'medium', type: 'why_role' },
    ]);
  });

  it('a choice answer must be one of the options: exact text, or the same words in another case', () => {
    const select = q('1', 'Preferred office?', { kind: 'select', options: ['New York', 'San Francisco'] });
    expect(checkAnswers([select], out([{ id: '1', answer: 'san francisco' }]))[0]).toMatchObject({
      answer: 'San Francisco',
      needsInput: false,
    });
    expect(checkAnswers([select], out([{ id: '1', answer: 'Oakland' }]))[0]).toMatchObject({ answer: '', needsInput: true });
  });

  it('missing answers, empty answers and needs_input all come back as "needs your input"', () => {
    const qs = [q('1', 'a'), q('2', 'b'), q('3', 'c')];
    const result = checkAnswers(qs, out([{ id: '2', answer: '   ' }, { id: '3', answer: 'guess', needs_input: true }]));
    expect(result.map((r) => [r.id, r.needsInput, r.answer, r.confidence])).toEqual([
      ['1', true, '', 'low'],
      ['2', true, '', 'low'],
      ['3', true, '', 'low'],
    ]);
  });

  it('sensitive answers carry their category and the type "other"', () => {
    const sponsor = { ...q('6', 'Sponsorship?', { kind: 'select', options: ['Yes', 'No'] }), category: 'work_auth' as const };
    expect(checkAnswers([sponsor], out([{ id: '6', answer: 'No', type: 'why_role' }]))[0]).toEqual({
      id: '6',
      answer: 'No',
      needsInput: false,
      confidence: 'high',
      type: 'other',
      sensitive: 'work_auth',
    });
  });
});
