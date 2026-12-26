// @vitest-environment jsdom
// Ashby adapter 对照 fixtures/ashby/ 的真实页面：
// 每页旁边的 <公司>.questions.json 是页面自己请求到的表单定义（ApiJobPosting），每道题都要被 collectFields 找到，
// 题目、类型、必填、选项都对得上；再逐题写明 adapter + fieldMatcher 的结论，和几道选择题实际挑中的选项。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectAdapter } from '@/lib/adapters';
import { ashby } from '@/lib/adapters/ashby';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { chooseOptionIndex, dateFor, matchField } from '@/lib/mapping/fieldMatcher';
import type { Profile } from '@/utils/profile';
import { testProfile } from './testProfile';

type Entry = {
  isRequired: boolean;
  field: { path: string; title: string; type: string; selectableValues?: { label: string; value: string }[] };
};
type Form = { sections: { fieldEntries: Entry[] }[] };
type Questions = { title: string; applicationForm: Form; surveyForms: Form[] };

const FIXTURES = ['openai', 'notion', 'skydio'] as const;
type Fixture = (typeof FIXTURES)[number];

const load = (name: Fixture) =>
  new DOMParser().parseFromString(readFileSync(`fixtures/ashby/${name}.html`, 'utf8'), 'text/html');

// 存档页有几百 KB 到 2 MB，jsdom 解析一次、收集一次都要几百毫秒：只读的测试共用同一份。
// 要改页面的测试用 load() 拿一份新的
const parsed = new Map<Fixture, Document>();
const page = (name: Fixture): Document => {
  let doc = parsed.get(name);
  if (!doc) parsed.set(name, (doc = load(name)));
  return doc;
};
const collected = new Map<Fixture, ReturnType<typeof ashby.collectFields>>();
const fieldsOf = (name: Fixture) => {
  let fields = collected.get(name);
  if (!fields) collected.set(name, (fields = ashby.collectFields(page(name))));
  return fields;
};
const questions = (name: Fixture) =>
  JSON.parse(readFileSync(`fixtures/ashby/${name}.questions.json`, 'utf8')) as Questions;
const entries = (q: Questions) =>
  [q.applicationForm, ...q.surveyForms].flatMap((form) => form.sections.flatMap((s) => s.fieldEntries));

/** 字段按外层 [data-field-path] 认（Ashby 题目定义里的 path） */
const pathOf = (f: FieldDescriptor) => f.el.closest('[data-field-path]')?.getAttribute('data-field-path') ?? '';
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

const KINDS: Record<string, FieldDescriptor['kind']> = {
  String: 'text',
  Email: 'text',
  Phone: 'text',
  LongText: 'textarea',
  File: 'file',
  Boolean: 'radio', // Yes / No 两个按钮
  ValueSelect: 'radio',
  MultiValueSelect: 'checkbox',
  Location: 'combobox',
  Date: 'date',
};

const META: Record<Fixture, { company: string; title: string; location: string }> = {
  openai: { company: 'OpenAI', title: 'Software Engineer, Scaled Abuse', location: 'San Francisco' },
  notion: {
    company: 'Notion',
    title: 'Software Engineer, Developer Platform',
    location: 'San Francisco, California; New York, New York',
  },
  skydio: { company: 'Skydio', title: 'Wireless Software Engineer', location: 'San Mateo, California, United States' },
};

describe('ashby.detect', () => {
  it.each([
    'https://jobs.ashbyhq.com/openai/3c67f712-697d-48d8-b05c-01be896e61da/application',
    'https://jobs.ashbyhq.com/openai/3c67f712-697d-48d8-b05c-01be896e61da', // Overview 页：认得出来，但没有表单
  ])('%s', (url) => {
    expect(ashby.detect(new URL(url), document)).toBe(true);
    expect(detectAdapter(new URL(url), document)?.id).toBe('ashby');
  });

  it.each(['https://jobs.lever.co/zoox/1/apply', 'http://jobs.ashbyhq.com/openai/1/application', 'https://ashbyhq.com/'])(
    'not %s',
    (url) => {
      expect(ashby.detect(new URL(url), document)).toBe(false);
    },
  );

  it('the Overview tab without the form is not a form', () => {
    const doc = new DOMParser().parseFromString(
      '<h1 class="ashby-job-posting-heading">Backend Engineer</h1><a href="./application">Apply for this Job</a>',
      'text/html',
    );
    expect(ashby.isApplicationForm(doc)).toBe(false);
    expect(ashby.collectFields(doc)).toEqual([]);
    expect(ashby.resumeInput(doc)).toBeNull();
  });

  it('only questions inside the application form containers are collected', () => {
    const doc = new DOMParser().parseFromString(
      `<div data-field-path="elsewhere"><label class="ashby-application-form-question-title">Search jobs</label><input></div>
       <div class="ashby-application-form-container">
         <div data-field-path="_systemfield_email">
           <label class="ashby-application-form-question-title" for="_systemfield_email">Email</label>
           <input id="_systemfield_email" type="email">
         </div>
       </div>`,
      'text/html',
    );
    expect(ashby.collectFields(doc).map((f) => f.label)).toEqual(['Email']);
  });

  it('job meta falls back to the page title', () => {
    const doc = new DOMParser().parseFromString('<title>Firmware Engineer @ Acme Robotics</title>', 'text/html');
    expect(ashby.getJobMeta(doc)).toEqual({ company: 'Acme Robotics', title: 'Firmware Engineer' });
  });
});

describe.each(FIXTURES)('fixtures/ashby/%s', (name) => {
  const doc = page(name);
  const fields = fieldsOf(name);
  const byPath = new Map(fields.map((f) => [pathOf(f), f]));
  const defined = entries(questions(name));

  it('is an application form', () => {
    expect(ashby.isApplicationForm(doc)).toBe(true);
  });

  it('job meta', () => {
    expect(ashby.getJobMeta(doc)).toEqual(META[name]);
    expect(questions(name).title).toBe(META[name].title);
  });

  it('one field per question, in page order', () => {
    expect(fields.map(pathOf)).toEqual(defined.map((e) => e.field.path));
  });

  it('every question has the right label, kind, required flag and options', () => {
    for (const { field: def, isRequired } of defined) {
      const field = byPath.get(def.path);
      expect(field, `${name}: ${def.path} (${def.title})`).toBeDefined();
      if (!field) continue;
      const options = def.selectableValues?.map((v) => squash(v.label));
      // 只有一个选项的多选组（同意类）当单个 checkbox 收，题目是题目、不是那个选项
      const single = def.type === 'MultiValueSelect' && options?.length === 1;
      expect(squash(field.label), def.path).toBe(squash(def.title));
      expect(field.kind, def.path).toBe(KINDS[def.type]);
      expect(field.required, `${def.path} required`).toBe(isRequired);
      expect(field.multiple ?? false, `${def.path} multiple`).toBe(def.type === 'MultiValueSelect' && !single);
      if (def.type === 'Boolean') {
        expect(field.options).toEqual(['Yes', 'No']);
        expect(field.buttons?.map((b) => b.getAttribute('data-option'))).toEqual(['yes', 'no']);
      } else if (options && !single) {
        expect(field.options, `${def.path} options`).toEqual(options);
        expect(field.inputs).toHaveLength(options.length);
      }
      if (def.type === 'Date') expect(field.dateFormat).toBe('MM/DD/YYYY');
    }
  });

  it('the resume goes to the Resume question, not to the "Autofill from resume" box', () => {
    const input = ashby.resumeInput(doc);
    expect(input?.id).toBe('_systemfield_resume');
    const autofill = doc.querySelector('.ashby-application-form-autofill-uploader input[type=file]');
    expect(autofill).not.toBeNull();
    expect(fields.some((f) => f.el === autofill)).toBe(false);
  });

  it('skips the hidden checkbox behind each Yes/No pair', () => {
    for (const hidden of doc.querySelectorAll('.ashby-application-form-input-yesno input[type=checkbox]')) {
      expect(fields.some((f) => f.el === hidden || f.inputs?.includes(hidden as HTMLInputElement))).toBe(false);
    }
  });
});

// 键是 data-field-path；值是 matchField 用测试 profile 得到的 key，null = 不填（交给 Review / LLM 或我自己）。
// 文件框（简历、cover letter）单独测
const EXPECTED: Record<Fixture, Record<string, string | null>> = {
  openai: {
    _systemfield_name: 'personal.fullName', // "Legal Name"
    'acf25a78-91cd-4fd8-ab58-db6ecf806533': 'personal.preferredName', // Preferred Name (if applicable)
    _systemfield_email: 'personal.email',
    '60eb9b55-1874-4af6-9c3c-5593a7075191': 'personal.phone',
    '4d72cf75-e65f-4af7-a6a1-981ac38ab84c': 'links.linkedin',
    _systemfield_location: 'personal.location.cityState',
    'f200179f-a2f6-4730-8937-3e84c2286beb': 'preferences.startDate', // 日期框
    'fa073c03-b0bc-47ce-925f-2f19ddc5c842': 'workAuth.authorizedUS', // "in the country where the job is located"
    '470aecd9-97e0-4c4e-8b31-4946cefa9c28': 'workAuth.needsSponsorshipFuture',
    '2aef4b47-4c69-43df-ae02-d4c4cf16fd27': null, // 每周三天去美国办公室：由我答
    '14f01867-cd65-4372-9c87-0e8ce660c16a': null, // Additional Information
    'cb991a40-fc6f-44d1-af7d-5adc8cebca56': null, // 写代码的时间比例
    '2029ebf2-02f7-474d-828b-836d26da4450': null, // 偏好的技术方向
    '66623b98-3130-4690-8aba-1e868368bbce': null, // 几年工作经验
    'a90e16d2-baaf-4c31-b3e5-70b53f261040': null, // 仲裁协议：同意类
    '7fe82de7-a1d7-4d8a-95a5-e5cc9adc84ea': null, // "I hereby certify…"：同意类
    'e12ab27d-8b91-4297-9f6b-1de415c76ba7': 'eeo.veteran', // 问卷里的，path 不是系统字段，按题目认
  },
  notion: {
    _systemfield_name: 'personal.fullName',
    _systemfield_email: 'personal.email',
    '8039f8aa-c269-467e-bdea-dec068474224': 'personal.phone',
    _systemfield_location: 'personal.location.cityState',
    'dbb7e595-3d7b-4a1f-b0b6-76497b74b4cb': 'links.linkedin',
    'b0a5aba8-dbb7-41a9-b548-f72cc3e48956': null, // 代词：profile 里没有
    'e01a85db-feaa-42b3-a9ad-69b1dcbbab3f': null, // 每周一二四去办公室：由我答
    '790b5934-74f5-46f5-897a-675b7f37f2f3': 'workAuth.needsSponsorshipFuture', // "require Notion to sponsor an immigration case"
    '0b3b7773-f6d9-4032-9ab1-368c4164e95a': null, // how did you hear，多选
    _systemfield_eeoc_gender: 'eeo.gender',
    _systemfield_eeoc_race: 'eeo.raceEthnicity',
    _systemfield_eeoc_veteran_status: 'eeo.veteran',
  },
  skydio: {
    _systemfield_name: 'personal.fullName',
    _systemfield_email: 'personal.email',
    phone: 'personal.phone',
    question_21157025003: 'links.linkedin',
    question_21157026003: 'links.portfolio', // Website
    question_21157027003: 'preferences.howDidYouHear', // "How did you find out about Skydio?"，文本框
    question_21157028003: null, // 以前在政府工作过吗
    question_21244192003: null, // 每周五天去办公室：由我答
    _systemfield_eeoc_gender: 'eeo.gender',
    _systemfield_eeoc_race: 'eeo.raceEthnicity',
    _systemfield_eeoc_veteran_status: 'eeo.veteran',
  },
};

describe.each(FIXTURES)('fixtures/ashby/%s: adapter + fieldMatcher', (name) => {
  const fields = fieldsOf(name).filter((f) => f.kind !== 'file');
  const expected = EXPECTED[name];
  const profile = testProfile();

  it('every collected field has an expected result, and every expected field is collected', () => {
    expect(fields.map(pathOf).sort()).toEqual(Object.keys(expected).sort());
  });

  it.each(Object.entries(expected))('%s → %s', (path, key) => {
    const field = fields.find((f) => pathOf(f) === path);
    expect(field, path).toBeDefined();
    if (field) expect(matchField(field, profile)?.key ?? null).toBe(key);
  });
});

/** 一道选择题按 profile 挑中的选项 */
function picked(name: Fixture, path: string, profile: Profile): string | undefined {
  const field = fieldsOf(name).find((f) => pathOf(f) === path);
  const match = field && matchField(field, profile);
  if (!field?.options || !match) return undefined;
  const index = chooseOptionIndex(match, field.options);
  return index === undefined ? undefined : field.options[index];
}

describe('Ashby questions pick the right option', () => {
  const profile = testProfile();

  it.each<[Fixture, string, string | undefined]>([
    ['openai', 'fa073c03-b0bc-47ce-925f-2f19ddc5c842', 'Yes'],
    ['openai', '470aecd9-97e0-4c4e-8b31-4946cefa9c28', 'No'],
    ['notion', '790b5934-74f5-46f5-897a-675b7f37f2f3', 'No'],
    ['notion', '_systemfield_eeoc_gender', 'Female'],
    ['notion', '_systemfield_eeoc_race', 'Asian (Not Hispanic or Latino)'],
    ['notion', '_systemfield_eeoc_veteran_status', 'I am not a protected veteran'],
    ['skydio', '_systemfield_eeoc_race', 'Asian (Not Hispanic or Latino)'],
    ['openai', 'e12ab27d-8b91-4297-9f6b-1de415c76ba7', 'I am not a protected veteran'],
  ])('%s %s → %s', (name, path, wanted) => {
    expect(picked(name, path, profile)).toBe(wanted);
  });

  it('the start date is written as MM/DD/YYYY only when the profile has a full date', () => {
    const field = fieldsOf('openai').find((f) => f.kind === 'date');
    expect(field?.dateFormat).toBe('MM/DD/YYYY');
    if (!field?.dateFormat) return;
    const month = matchField(field, testProfile()); // 'June 2026'：没有日，不猜
    expect(month && dateFor(month, field.dateFormat)).toBeUndefined();
    const day = matchField(field, testProfile((p) => (p.preferences = { ...p.preferences, startDate: 'January 1, 2027' })));
    expect(day && dateFor(day, field.dateFormat)).toBe('01/01/2027');
  });
});

// 我自己的答案：不是退伍军人、race 填 "Chinese"、不是 Hispanic、男性；how did you hear 的顺序
describe('Ashby with my own answers', () => {
  const profile = testProfile((p) => {
    p.eeo = { ...p.eeo, gender: 'Male', hispanicLatino: 'No', race: 'Chinese', veteran: 'I am not a veteran' };
    p.preferences = { ...p.preferences, howDidYouHear: ['Company website', 'LinkedIn', 'Indeed', 'Job board', 'Other'] };
  });

  it.each<[Fixture, string, string]>([
    ['notion', '_systemfield_eeoc_gender', 'Male'],
    // "Chinese" → "East Asian" → "Asian"，宽松匹配到 "Asian (Not Hispanic or Latino)"
    ['notion', '_systemfield_eeoc_race', 'Asian (Not Hispanic or Latino)'],
    ['skydio', '_systemfield_eeoc_race', 'Asian (Not Hispanic or Latino)'],
    // 不是退伍军人，自然也不是受保护的退伍军人
    ['notion', '_systemfield_eeoc_veteran_status', 'I am not a protected veteran'],
    ['openai', 'e12ab27d-8b91-4297-9f6b-1de415c76ba7', 'I am not a protected veteran'],
  ])('%s %s → %s', (name, path, wanted) => {
    expect(picked(name, path, profile)).toBe(wanted);
  });

  it('"How did you find out about Skydio?" is a text box: the first source', () => {
    const field = fieldsOf('skydio').find((f) => pathOf(f) === 'question_21157027003');
    const match = field && matchField(field, profile);
    expect(match?.value).toMatchObject({ type: 'text', text: 'Company website' });
  });
});
