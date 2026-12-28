// 填 profile 的表单（设置页、向导）背后的逻辑：草稿 ↔ profile 来回不丢东西、错误对回哪一格、
// 从简历读出来的怎么合进去；没有 API key 时从简历文字里读格式固定的；Claude 读回来的和原文核对。
// 还有第一次装上时打开向导，和练习页不记录、不问 Claude。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { LlmClient } from '@/lib/llm/call';
import { practiceAsk, practiceSend } from '@/lib/practice/practice';
import { emptyDraft, emptyEducation, emptyExperience, fromDraft, mergeFacts, NO_FACTS, toDraft, type ProfileDraft } from '@/lib/profile/draft';
import { openSettings, openSetupOnInstall } from '@/lib/profile/openSetup';
import { checkResume, readResume, RESUME_SYSTEM, type ResumeOutput } from '@/lib/profile/resumeClaude';
import { factsFromText } from '@/lib/profile/resumeText';
import { profileItem } from '@/utils/storage';
import { testProfile } from './testProfile';

const full = () =>
  testProfile((p) => {
    p.links = { ...p.links, other: ['https://a.dev', 'https://b.dev'] };
    p.experience?.push({ company: 'Acme', title: 'Engineer', start: '2024-01', current: true, bullets: ['Built A, B', 'Shipped C'] });
    p.preferences = { ...p.preferences, howDidYouHear: ['Company website', 'LinkedIn'], relocate: false };
    p.skills = ['C++', 'CAD (Fusion, SolidWorks)'];
    p.answers = { 'which office': 'New York' };
    p.summary = 'Two\n\nparagraphs.';
  });

const valid = (change: (d: ProfileDraft) => void = () => {}): ProfileDraft => {
  const draft = toDraft(testProfile());
  change(draft);
  return draft;
};

function errorsOf(draft: ProfileDraft): Record<string, string> {
  const result = fromDraft(draft);
  if (result.ok) throw new Error('expected errors');
  return Object.fromEntries(result.errors);
}

describe('profile draft', () => {
  it('keeps everything through the form, the saved answers too', () => {
    const profile = full();
    expect(fromDraft(toDraft(profile), profile.answers)).toEqual({ ok: true, profile });
  });

  it('an empty form asks for the required fields and chooses no work authorization answer', () => {
    expect(errorsOf(emptyDraft())).toEqual({
      'personal.firstName': 'Required',
      'personal.lastName': 'Required',
      'personal.email': 'Enter an email address like you@example.com.',
      'personal.phone': 'Required',
      'personal.location.city': 'Required',
      'personal.location.state': 'Required',
      'workAuth.usCitizen': 'Choose Yes or No.',
      'workAuth.authorizedUS': 'Choose Yes or No.',
      'workAuth.needsSponsorshipNow': 'Choose Yes or No.',
      'workAuth.needsSponsorshipFuture': 'Choose Yes or No.',
    });
  });

  it('drops entries left blank, and points errors at the entry on the form', () => {
    const errors = errorsOf(
      valid((d) => {
        d.education = [];
        d.experience = [emptyExperience(), { ...emptyExperience(), company: 'Acme', title: 'Engineer', start: '2024-01' }];
        d.links.other = 'a.dev\nnot a link';
      }),
    );
    expect(errors).toMatchObject({ 'links.other': 'Enter a full link, like https://example.com/you.' });
    // 日期的前后关系要别的都对了才查
    expect(errorsOf(valid((d) => (d.experience = [emptyExperience(), { ...emptyExperience(), company: 'Acme', title: 'Engineer', start: '2024-01' }])))).toEqual({
      'experience.1.end': 'Set an end month, or mark as current (not both)',
    });
    expect(errorsOf(valid((d) => (d.education = [emptyEducation(), { ...emptyEducation(), school: 'MIT' }])))).toMatchObject({
      'education.1.degree': 'Required',
      'education.1.end': 'Pick a month and a year.',
    });
    const blank = fromDraft(valid((d) => (d.education = [emptyEducation()])));
    expect(blank.ok && blank.profile.education).toEqual([]);
  });

  it('adds https:// to links typed without it, and refuses contradictory work authorization', () => {
    const result = fromDraft(valid((d) => (d.links.linkedin = ' linkedin.com/in/ada ')));
    expect(result.ok && result.profile.links.linkedin).toBe('https://linkedin.com/in/ada');
    expect(errorsOf(valid((d) => (d.workAuth.needsSponsorshipNow = true)))).toHaveProperty(['workAuth.needsSponsorshipNow']);
  });
});

describe('mergeFacts', () => {
  const facts = {
    ...NO_FACTS,
    personal: { ...NO_FACTS.personal, firstName: 'Ada', email: 'ada@example.com' },
    education: [{ ...emptyEducation(), school: 'MIT' }],
    skills: ['Rust', 'Go'],
  };

  it('fills only what is still empty, and says what it filled', () => {
    const draft = emptyDraft();
    draft.personal.email = 'mine@example.com';
    draft.education = [emptyEducation()]; // 点了 Add、还没写
    const merged = mergeFacts(draft, facts);
    expect(merged.filled).toEqual(['first name', 'education', 'skills']);
    expect(merged.draft).toMatchObject({ personal: { firstName: 'Ada', email: 'mine@example.com' }, education: [{ school: 'MIT' }], skills: 'Rust\nGo' });
    expect(draft.personal.firstName).toBe(''); // 不改传进来的
    expect(mergeFacts(merged.draft, { ...facts, education: [{ ...emptyEducation(), school: 'CMU' }] }).filled).toEqual([]);
  });
});

const RESUME = `ADA LOVELACE
San Francisco, CA 94110 | (415) 555-0100 | ada.lovelace@example.com | linkedin.com/in/adalovelace | github.com/ada
Education
University of California, Berkeley Berkeley, CA
B.S. Computer Science, GPA 3.8 Aug 2022 – May 2026
Experience
Analytical Engines, Software Engineer Intern Jun 2025 – Sep 2025
• Built a compiler for the
analytical engine
Notes, github.com/ada/compiler
Languages: Rust, C++`;

describe('factsFromText (no API key)', () => {
  it('reads the fields with a fixed format, and leaves the rest', () => {
    expect(factsFromText(RESUME)).toEqual({
      ...NO_FACTS,
      personal: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada.lovelace@example.com', phone: '(415) 555-0100', city: 'San Francisco', state: 'CA', zip: '94110' },
      links: { linkedin: 'https://www.linkedin.com/in/adalovelace', github: 'https://github.com/ada', portfolio: '' },
    });
  });

  it('gives up when there are two, or the line is not clearly it', () => {
    const { personal, links } = factsFromText(`Curriculum Vitae
Austin, TX | Boston, MA | a@example.com | b@example.com | 415-555-0100 | 415-555-0199
ID 20230-415-555-0100, github.com/acme/tool
Paris, FR`);
    expect(personal).toEqual(NO_FACTS.personal);
    expect(links).toEqual(NO_FACTS.links);
    expect(factsFromText('Ada Lovelace\nada99@example.com').personal).toMatchObject({ firstName: '', lastName: '' }); // 姓对不上用户名
    expect(factsFromText('Ada Lovelace\n+1 415.555.0100, 415-555-0100').personal.phone).toBe('+1 415.555.0100'); // 同一个号码
  });
});

const output = (): ResumeOutput => ({
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada.lovelace@example.com',
  phone: '(415) 555-0100',
  city: 'San Francisco',
  state: 'CA',
  zip: '94110',
  linkedin: 'https://linkedin.com/in/adalovelace',
  github: 'https://github.com/ada',
  portfolio: 'https://ada.dev',
  education: [
    { school: 'University of California, Berkeley', degree: 'Bachelor of Science', major: 'Computer Science', start: '2022-08', end: '2026-05', gpa: '3.8' },
    { school: 'MIT', degree: 'PhD', major: 'Physics', start: '', end: '', gpa: '' },
  ],
  experience: [
    {
      company: 'Analytical Engines',
      title: 'Software Engineer Intern',
      location: 'London',
      start: '2025-06',
      end: '2025-10',
      current: false,
      bullets: ['Built a compiler for the analytical engine', 'Led a team of 12'],
    },
    { company: 'Made Up Inc', title: 'Software Engineer Intern', location: '', start: '', end: '', current: true, bullets: [] },
  ],
  skills: ['Rust', 'C++', 'Rust', 'Kubernetes'],
});

describe('checkResume (Claude read it)', () => {
  it('keeps only what the resume says', () => {
    const facts = checkResume(output(), RESUME);
    expect(facts.personal).toMatchObject({ firstName: 'Ada', state: 'CA', zip: '94110' });
    expect(facts.links).toEqual({ linkedin: 'https://linkedin.com/in/adalovelace', github: 'https://github.com/ada', portfolio: '' });
    expect(facts.education).toEqual([
      { school: 'University of California, Berkeley', degree: 'Bachelor of Science', major: 'Computer Science', start: '2022-08', end: '2026-05', gpa: '3.8' },
    ]);
    expect(facts.experience).toEqual([
      // 地点、10 月、第二条要点、第二家公司简历里都没有；要点断了行也认得出
      { company: 'Analytical Engines', title: 'Software Engineer Intern', location: '', start: '2025-06', end: '', current: false, bullets: 'Built a compiler for the analytical engine' },
    ]);
    expect(facts.skills).toEqual(['Rust', 'C++']);
  });

  it('dates: numbers count as months; a year alone does not', () => {
    const start = (text: string, value: string) =>
      checkResume({ ...output(), experience: [{ ...output().experience[0]!, start: value }] }, `Analytical Engines ${text}`).experience[0]?.start;
    expect(start('06/2025 - 09/2025', '2025-06')).toBe('2025-06');
    expect(start('2025-06', '2025-06')).toBe('2025-06');
    expect(start('2025', '2025-01')).toBe('');
    expect(start('Jun 2024', '2025-06')).toBe('');
  });

  it('sends only the resume text, never asks for work authorization', async () => {
    const stream = vi.fn((_params: unknown, _options?: unknown) => ({
      async *[Symbol.asyncIterator]() {},
      finalMessage: async () => ({ model: 'm', stop_reason: 'end_turn', usage: {}, parsed_output: output() }),
    }));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const client = { beta: { messages: { stream } } } as unknown as LlmClient;
    const facts = await readResume(RESUME, { client, model: 'claude-haiku-5-5' });
    expect(facts.skills).toEqual(['Rust', 'C++']);
    const params = stream.mock.calls[0]?.[0] as { system: string; messages: unknown; output_config: { format: unknown } };
    expect(params.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: `<resume>\n${RESUME}\n</resume>` }] }]);
    expect(params.system).toBe(RESUME_SYSTEM);
    expect(JSON.stringify(params.output_config.format)).not.toMatch(/citizen|sponsor|gender|race|salary/i);
  });
});

describe('opening the setup guide', () => {
  beforeEach(() => fakeBrowser.reset());

  it('opens by itself only on a first install without a profile', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await openSetupOnInstall('update');
    await openSetupOnInstall('chrome_update');
    expect(create).not.toHaveBeenCalled();
    await openSetupOnInstall('install');
    expect(create).toHaveBeenCalledExactlyOnceWith({ url: expect.stringMatching(/\/options\.html#setup$/), active: true });
    await profileItem.setValue(testProfile());
    await openSetupOnInstall('install');
    expect(create).toHaveBeenCalledOnce();
  });

  it('Settings opens the guide until there is a profile', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    const options = vi.spyOn(fakeBrowser.runtime, 'openOptionsPage').mockResolvedValue(undefined);
    await openSettings();
    expect(create).toHaveBeenCalledOnce();
    expect(options).not.toHaveBeenCalled();
    await profileItem.setValue(testProfile());
    await openSettings();
    expect(create).toHaveBeenCalledOnce();
    expect(options).toHaveBeenCalledOnce();
  });
});

describe('practice page', () => {
  it('records nothing and gives a sample draft instead of asking Claude; pay is still mine to fill in', async () => {
    const sent = vi.spyOn(fakeBrowser.runtime, 'sendMessage');
    expect(await practiceSend({ type: 'companyHistory', url: 'https://a.example/', company: 'A' })).toEqual({ ok: true });
    const reply = await practiceAsk({
      job: { url: 'https://a.example/', company: 'A', title: 'B' },
      questions: [
        { id: 'why', label: 'Why Practice Robotics?', kind: 'textarea', required: true },
        { id: 'pay', label: 'Desired salary', kind: 'text', required: false },
      ],
    });
    expect(reply).toMatchObject({ ok: true, answers: [{ id: 'why', needsInput: false, confidence: 'medium' }], skipped: [{ id: 'pay' }] });
    expect(sent).not.toHaveBeenCalled();
  });
});
