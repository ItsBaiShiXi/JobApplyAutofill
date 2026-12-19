// @vitest-environment jsdom
// Greenhouse adapter 对照 fixtures/greenhouse/ 的真实页面：
// 每道题（以旁边 .questions.json 的公开 API 为准）都要被 collectFields 找到，题目、必填、多选都对得上；
// 再逐题写明 adapter + fieldMatcher 的结论。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { greenhouse } from '@/lib/adapters/greenhouse';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { chooseOptionIndex, matchField } from '@/lib/mapping/fieldMatcher';
import { testProfile } from './testProfile';

type ApiField = { name: string; type: string };
type ApiQuestion = { label: string; description?: string | null; required: boolean; fields: ApiField[] };
type ApiData = {
  title: string;
  company_name: string;
  location?: { name: string };
  questions: ApiQuestion[];
  location_questions?: ApiQuestion[] | null;
  compliance?: { questions: ApiQuestion[] }[] | null;
  demographic_questions?: {
    questions: { id: number; label: string; required: boolean; type: string; answer_options: { label: string }[] }[];
  } | null;
  education?: string | null;
};

const FIXTURES = ['anthropic', 'anduril', 'nuro-embed', 'discord', 'databricks-embed'] as const;

const load = (name: string) => ({
  doc: new DOMParser().parseFromString(readFileSync(`fixtures/greenhouse/${name}.html`, 'utf8'), 'text/html'),
  api: JSON.parse(readFileSync(`fixtures/greenhouse/${name}.questions.json`, 'utf8')) as ApiData,
});

/** 和 API 里的字段名对应：单选 / 多选组用 input 的 name，其余用元素 id */
const fieldName = (f: FieldDescriptor) => f.inputs?.[0]?.name ?? f.el.id;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** API 的说明是 HTML；比较时去掉标签和所有空白 */
const htmlText = (html: string) =>
  (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, '');

const KINDS: Record<string, readonly string[]> = {
  input_text: ['text'],
  textarea: ['textarea'],
  input_file: ['file'],
  multi_value_single_select: ['combobox', 'select', 'radio'],
  multi_value_multi_select: ['checkbox', 'combobox', 'select'],
};

// 页面上有、API 的 questions 里没有的系统字段：电话旁的国家下拉、教育经历、Hispanic 题（API 只列 race）、GDPR 同意框
const SYSTEM_FIELD = /^(country|hispanic_ethnicity|gdpr_\w+)$|--0$/;

describe('greenhouse.detect', () => {
  it.each([
    'https://job-boards.greenhouse.io/discord/jobs/8948573002',
    'https://boards.greenhouse.io/discord/jobs/8948573002',
    'https://job-boards.greenhouse.io/embed/job_app?for=databricks&token=8410762002',
  ])('%s', (url) => {
    expect(greenhouse.detect(new URL(url), document)).toBe(true);
  });

  it.each(['https://jobs.lever.co/acme/1', 'https://www.databricks.com/company/careers?gh_jid=8410762002'])('not %s', (url) => {
    expect(greenhouse.detect(new URL(url), document)).toBe(false);
  });

  it('a page without the application form is not a form', () => {
    const doc = new DOMParser().parseFromString('<main><h1>Jobs at Acme</h1></main>', 'text/html');
    expect(greenhouse.isApplicationForm(doc)).toBe(false);
    expect(greenhouse.collectFields(doc)).toEqual([]);
    expect(greenhouse.resumeInput(doc)).toBeNull();
  });
});

describe.each(FIXTURES)('fixtures/greenhouse/%s', (name) => {
  const { doc, api } = load(name);
  const fields = greenhouse.collectFields(doc);
  const byName = new Map(fields.map((f) => [fieldName(f), f]));

  it('is an application form', () => {
    expect(greenhouse.isApplicationForm(doc)).toBe(true);
  });

  it('job meta matches the API', () => {
    const meta = greenhouse.getJobMeta(doc);
    expect(meta.title).toBe(squash(api.title));
    expect(meta.company).toBe(api.company_name);
    // 内嵌版有的只有表单，没有地点和 JD
    if (meta.location !== undefined) expect(meta.location).toBe(api.location?.name);
    if (doc.querySelector('.job__description')) expect(meta.jdText?.length).toBeGreaterThan(500);
  });

  it('finds the resume and cover letter inputs', () => {
    const apiFiles = api.questions.flatMap((q) => q.fields).filter((f) => f.type === 'input_file').map((f) => f.name);
    expect(greenhouse.resumeInput(doc)?.id).toBe('resume');
    expect(greenhouse.coverLetterInput?.(doc)?.id ?? null).toBe(apiFiles.includes('cover_letter') ? 'cover_letter' : null);
  });

  it('collects every question with the right label, kind and required flag', () => {
    for (const q of [...api.questions, ...(api.location_questions ?? [])]) {
      for (const f of q.fields) {
        // 经纬度是隐藏字段；*_text 是点 “Enter manually” 才出现的粘贴框
        if (f.type === 'input_hidden' || f.name.endsWith('_text')) continue;
        const id = f.name === 'location' ? 'candidate-location' : f.name;
        const field = byName.get(id);
        expect(field, `${name}: ${id} (${q.label})`).toBeDefined();
        if (!field) continue;
        if (f.name !== 'location') expect(squash(field.label), id).toBe(squash(q.label));
        // API 说 location 是文本框，页面上其实是联网搜索的下拉
        expect(f.name === 'location' ? ['combobox'] : KINDS[f.type], `${id} is ${field.kind}`).toContain(field.kind);
        expect(field.required, `${id} required`).toBe(q.required);
        expect(field.multiple ?? false, `${id} multiple`).toBe(f.type === 'multi_value_multi_select');
        if (q.description && htmlText(q.description)) {
          expect(field.description?.replace(/\s+/g, ''), `${id} description`).toBe(htmlText(q.description));
        }
      }
    }
  });

  it('collects the EEO questions', () => {
    for (const c of api.compliance ?? []) {
      for (const f of c.questions.flatMap((q) => q.fields)) {
        // race 要等 Hispanic 选了 No 才出现在页面上
        const id = f.name === 'race' ? 'hispanic_ethnicity' : f.name;
        expect(byName.get(id), `${name}: ${id}`).toBeDefined();
      }
    }
    for (const q of api.demographic_questions?.questions ?? []) {
      const field = byName.get(String(q.id));
      expect(field, `${name}: ${q.id} (${q.label})`).toBeDefined();
      expect(field?.label).toBe(squash(q.label));
      expect(field?.required).toBe(q.required);
      expect(field?.multiple ?? false).toBe(q.type === 'multi_value_multi_select');
    }
  });

  it('collects education when the job asks for it', () => {
    if (!api.education) return;
    for (const id of ['school--0', 'degree--0', 'discipline--0']) {
      expect(byName.get(id)?.required, id).toBe(api.education === 'education_required');
    }
  });

  it('collects nothing else: no honeypots, no phone flag search box', () => {
    const apiNames = new Set([
      ...api.questions.flatMap((q) => q.fields.map((f) => f.name)),
      ...(api.location_questions?.length ? ['candidate-location'] : []),
      ...(api.compliance ?? []).flatMap((c) => c.questions.flatMap((q) => q.fields.map((f) => f.name))),
      ...(api.demographic_questions?.questions ?? []).map((q) => String(q.id)),
    ]);
    const extra = fields.map(fieldName).filter((n) => !apiNames.has(n) && !SYSTEM_FIELD.test(n));
    expect(extra).toEqual([]);
    for (const f of fields) {
      expect(f.label, fieldName(f)).not.toBe('');
      expect(f.el.closest('[aria-hidden="true"]'), fieldName(f)).toBeNull();
    }
  });
});

/** 模拟页面后来加出的题：复制 #id 所在的 react-select，id 换成 newId，插在它后面 */
function cloneSelect(doc: Document, id: string, newId: string): Element {
  const wrapper = doc.getElementById(id)?.closest('.select');
  if (!wrapper) throw new Error(`no react-select #${id}`);
  const copy = wrapper.cloneNode(true) as Element;
  for (const node of copy.querySelectorAll('[id], [for], [aria-labelledby]')) {
    for (const attr of ['id', 'for', 'aria-labelledby']) {
      const value = node.getAttribute(attr);
      if (value) node.setAttribute(attr, value.replaceAll(id, newId));
    }
  }
  wrapper.after(copy);
  return copy;
}

describe('greenhouse.collectFields: questions added after load', () => {
  it('skips a second education entry added with "Add another" (its labels repeat the first one)', () => {
    const { doc } = load('anduril');
    cloneSelect(doc, 'school--0', 'school--1');
    const ids = greenhouse.collectFields(doc).map((f) => f.el.id);
    expect(ids).toContain('school--0');
    expect(ids).not.toContain('school--1');
  });

  it('collects race once it appears (after Hispanic = No), mapped by id', () => {
    const { doc } = load('nuro-embed');
    const label = cloneSelect(doc, 'hispanic_ethnicity', 'race').querySelector('label');
    if (label) label.textContent = 'Please identify your race';
    const field = greenhouse.collectFields(doc).find((f) => f.el.id === 'race');
    expect(field?.label).toBe('Please identify your race');
    expect(field?.profileKey).toBe('eeo.race');
    expect(field && matchField(field, testProfile())?.key).toBe('eeo.race');
  });
});

// 每道题经过 adapter + fieldMatcher 之后的结论。null = 不由规则填（交给答案库 / LLM / Review）。
// 文件框不在表里，由 resumeInput / coverLetterInput 处理
const EXPECTED: Record<(typeof FIXTURES)[number], Record<string, string | null>> = {
  anthropic: {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    question_18272538008: null, // (Optional) Personal Preferences
    question_18272539008: 'links.portfolio', // Website
    question_18272540008: null, // open to working in-person 25%
    question_18272541008: 'preferences.startDate', // When is the earliest you would want to start working with us?
    question_18272542008: null, // deadlines or timeline considerations
    question_18272543008: null, // AI Policy for Application（同意类）
    question_18272544008: null, // Why Anthropic?
    question_18272545008: 'workAuth.needsSponsorshipFuture', // Do you require visa sponsorship?
    question_18272546008: 'workAuth.needsSponsorshipFuture', // now or in the future ... sponsorship
    question_18272547008: null, // Additional Information
    question_18272548008: 'links.linkedin',
    question_18272549008: 'preferences.relocate',
    question_18272550008: null, // address ... if you would need to relocate, type "relocating"
    question_18272551008: null, // interviewed at Anthropic before
    question_18273008008: null,
    question_18273009008: null,
    question_18373546008: null, // arbitration（同意类）
    question_18375453008: null, // Agreement to Arbitrate（同意类）
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
  anduril: {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    'school--0': 'education.0.school',
    'degree--0': 'education.0.degree',
    'discipline--0': 'education.0.major',
    'end-month--0': 'education.0.endMonth',
    'end-year--0': 'education.0.endYear',
    question_12820295007: 'links.linkedin',
    question_12820296007: 'links.portfolio',
    question_12820297007: null, // CLEARANCE ELIGIBILITY（敏感，交给后面）
    question_12820298007: null, // past clearance level
    question_12820299007: 'workAuth.usPerson', // EXPORT CONTROLS（选项不是 Yes/No，挑选项时会放弃）
    question_12820300007: 'workAuth.authorizedUS', // U.S. WORK AUTHORIZATION
    question_12820301007: 'workAuth.needsSponsorshipFuture',
    question_12820302007: 'workAuth.usPerson', // U.S. Person status ... are you eligible
    question_12820303007: null, // HISTORY WITH ANDURIL
    question_12820304007: null, // employed by Anduril before
    question_12820305007: null, // CONFLICT OF INTEREST
    question_12820306007: null, // top location preference
    question_12820307007: null, // 3 months - 2 years of technical work ... start full time in 2027
    question_12820308007: 'preferences.howDidYouHear',
    question_12820309007: null, // If other, please specify
    question_13267361007: 'personal.firstName', // Legal First Name
    question_13267362007: 'personal.lastName', // Legal Last Name
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
  'nuro-embed': {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    'candidate-location': 'personal.location.cityState',
    question_69002855: 'links.linkedin',
    question_69002856: 'links.portfolio',
    question_69002857: 'workAuth.authorizedUS', // authorized to work in the country in which you are applying
    question_69002858: 'workAuth.needsSponsorshipFuture',
    question_69002859: null, // hybrid, 4 days a week in office
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
  discord: {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    'candidate-location': 'personal.location.cityState',
    'school--0': 'education.0.school',
    'degree--0': 'education.0.degree',
    'discipline--0': 'education.0.major',
    question_39275633002: 'links.linkedin',
    question_39275634002: 'links.portfolio', // Website
    question_39275635002: 'preferences.howDidYouHear',
    question_39275636002: 'workAuth.authorizedUS', // legally authorized to work in the United States
    question_39275637002: 'personal.location.inUS', // Are you currently located in the US?
    // demographic 版问卷：id 是数字，靠题目文字的规则
    4033064002: 'eeo.gender',
    4033065002: 'eeo.race', // Race and Ethnicity
    4033066002: 'eeo.veteran',
    4033067002: 'eeo.disability',
    4033068002: 'eeo.gender', // Gender Identity：选项是 Man / Woman……，Female 换成 Woman 来挑
    4033069002: null, // Race or Ethnicity，多选
    4033070002: null, // LGBTQ+（敏感，交给后面）
    gdpr_demographic_data_consent_given_1: null, // 同意类
  },
  'databricks-embed': {
    first_name: 'personal.firstName',
    last_name: 'personal.lastName',
    preferred_name: 'personal.preferredName',
    email: 'personal.email',
    phone: 'personal.phone',
    country: 'personal.location.country',
    question_39559954002: null, // AI project you're proud of
    question_39559955002: null, // failure deploying an LLM application
    question_39559956002: null, // travel to customer sites
    question_39568858002: null, // deployed an AI/ML system in production
    question_35231670002: 'links.linkedin',
    question_39559957002: 'links.github',
    question_35231672002: 'workAuth.authorizedUS', // authorized to work in the country in which you are applying
    question_35231673002: 'workAuth.needsSponsorshipFuture',
    'question_35231676002[]': null, // 出口管制，多选
    'question_35231677002[]': null, // 同上，多选
    gender: 'eeo.gender',
    hispanic_ethnicity: 'eeo.hispanicLatino',
    veteran_status: 'eeo.veteran',
  },
};

describe.each(FIXTURES)('fixtures/greenhouse/%s: adapter + fieldMatcher', (name) => {
  const { doc } = load(name);
  const fields = greenhouse.collectFields(doc).filter((f) => f.kind !== 'file');
  const expected = EXPECTED[name];
  const profile = testProfile();

  it('every collected field has an expected result, and every expected field is collected', () => {
    expect(fields.map(fieldName).sort()).toEqual(Object.keys(expected).sort());
  });

  it.each(Object.entries(expected))('%s → %s', (id, key) => {
    const field = fields.find((f) => fieldName(f) === id);
    expect(field, id).toBeDefined();
    if (field) expect(matchField(field, profile)?.key ?? null).toBe(key);
  });
});

describe('Discord demographic questions pick the right option', () => {
  const { doc, api } = load('discord');
  const fields = greenhouse.collectFields(doc);
  const profile = testProfile();

  it.each([
    [4033064002, 'Female'],
    [4033065002, 'Asian'],
    [4033066002, 'I am not a protected veteran'],
    [4033067002, 'No, I do not have a disability and have not had one in the past'],
    [4033068002, 'Woman'], // Gender Identity：选项是 Man / Woman / ……，profile 的 Female 对应 Woman
  ])('%s → %s', (id, wanted) => {
    const q = api.demographic_questions?.questions.find((x) => x.id === id);
    const field = fields.find((f) => f.el.id === String(id));
    const match = field && matchField(field, profile);
    expect(q && match).toBeTruthy();
    if (!q || !match) return;
    const options = q.answer_options.map((o) => o.label);
    const index = chooseOptionIndex(match, options);
    expect(index === undefined ? undefined : options[index]).toBe(wanted);
  });
});
