// @vitest-environment jsdom
// Lever adapter 对照 fixtures/lever/ 的真实页面：
// 自定义题以每张卡片的 baseTemplate（页面里 Lever 自己序列化的题目定义）为准，每道都要被 collectFields 找到，
// 题目、类型、必填、选项都对得上；标准题（姓名、邮箱……）和 EEO 题按 name 核对。
// 再逐题写明 adapter + fieldMatcher 的结论，和几道选择题实际挑中的选项。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectAdapter } from '@/lib/adapters';
import { lever } from '@/lib/adapters/lever';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { cleanLabel } from '@/lib/engine/labelFor';
import { chooseOptionIndex, matchField } from '@/lib/mapping/fieldMatcher';
import { testProfile } from './testProfile';

type TemplateField = { type: string; text: string; required: boolean; options?: { text: string }[] };
type Template = { text: string; fields: TemplateField[] };

const FIXTURES = ['zoox', 'palantir', 'wealthfront'] as const;
type Fixture = (typeof FIXTURES)[number];

const load = (name: Fixture) =>
  new DOMParser().parseFromString(readFileSync(`fixtures/lever/${name}.html`, 'utf8'), 'text/html');

// 存档页有几百 KB 到 2 MB，jsdom 解析一次、收集一次都要几百毫秒：只读的测试共用同一份。
// 要改页面的测试用 load() 拿一份新的
const parsed = new Map<Fixture, Document>();
const page = (name: Fixture): Document => {
  let doc = parsed.get(name);
  if (!doc) parsed.set(name, (doc = load(name)));
  return doc;
};
const collected = new Map<Fixture, ReturnType<typeof lever.collectFields>>();
const fieldsOf = (name: Fixture) => {
  let fields = collected.get(name);
  if (!fields) collected.set(name, (fields = lever.collectFields(page(name))));
  return fields;
};

/** 每张卡片的题目定义：cards[<uuid>][baseTemplate] 隐藏框里的 JSON；返回 [卡片前缀, 定义] */
function templates(doc: Document): [string, Template][] {
  return Array.from(doc.querySelectorAll<HTMLInputElement>('input[type=hidden][name$="[baseTemplate]"]'), (input) => [
    input.name.replace(/\[baseTemplate\]$/, ''),
    JSON.parse(input.value) as Template,
  ]);
}

/** 单选 / 多选组用 input 的 name，其余用元素自己的 name */
const fieldName = (f: FieldDescriptor) => f.inputs?.[0]?.name ?? f.el.getAttribute('name') ?? '';
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

const KINDS: Record<string, FieldDescriptor['kind']> = {
  text: 'text',
  textarea: 'textarea',
  'multiple-choice': 'radio',
  'multiple-select': 'checkbox',
  dropdown: 'select',
  university: 'select', // 选项列表很长，Wealthfront 用 Select2 包了一层
};

// 标准题（Lever 固定的 name）的题目
const STANDARD_LABELS: Record<string, string> = {
  resume: 'Resume/CV',
  name: 'Full name',
  pronouns: 'Pronouns',
  email: 'Email',
  phone: 'Phone',
  location: 'Current location',
  org: 'Current company',
  'urls[LinkedIn]': 'LinkedIn URL',
  'urls[GitHub]': 'GitHub URL',
  'urls[Portfolio]': 'Portfolio URL',
  'urls[Other]': 'Other website',
  comments: 'Additional information',
  'eeo[gender]': 'Gender',
  'eeo[race]': 'Race',
  'eeo[veteran]': 'Veteran status',
  'eeo[disability]': 'Disability status',
};

const META: Record<Fixture, { company: string; title: string; location: string }> = {
  zoox: { company: 'Zoox', title: 'Software Engineer - Mission Planning', location: 'Foster City, CA' },
  palantir: { company: 'Palantir Technologies', title: 'Backend Software Engineer - Defense', location: 'Palo Alto, CA' },
  wealthfront: {
    company: 'Wealthfront',
    title: 'Backend Engineer',
    location: 'Palo Alto, CA / New York City, NY / Seattle, WA / San Francisco, CA',
  },
};

describe('lever.detect', () => {
  it.each([
    'https://jobs.lever.co/zoox/6efb15a8-ebe0-4ffc-bcc6-1d8f8375dbee/apply',
    'https://jobs.lever.co/zoox/6efb15a8-ebe0-4ffc-bcc6-1d8f8375dbee', // 岗位页：认得出来，但没有表单
  ])('%s', (url) => {
    expect(lever.detect(new URL(url), document)).toBe(true);
    expect(detectAdapter(new URL(url), document)?.id).toBe('lever');
  });

  it.each([
    'https://job-boards.greenhouse.io/discord/jobs/8948573002',
    'https://jobs.eu.lever.co/acme/1/apply', // 只投美国岗位，不支持欧洲域名
    'http://jobs.lever.co/acme/1/apply',
  ])('not %s', (url) => {
    expect(lever.detect(new URL(url), document)).toBe(false);
  });

  it('the posting page without the form is not a form', () => {
    const doc = new DOMParser().parseFromString(
      '<div class="posting-header"><h2>Backend Engineer</h2></div><a href="./apply">Apply for this job</a>',
      'text/html',
    );
    expect(lever.isApplicationForm(doc)).toBe(false);
    expect(lever.collectFields(doc)).toEqual([]);
    expect(lever.resumeInput(doc)).toBeNull();
  });

  it('job meta falls back to the page title and the logo', () => {
    const titleOnly = new DOMParser().parseFromString('<title>Acme Robotics - Firmware Engineer</title>', 'text/html');
    expect(lever.getJobMeta(titleOnly)).toEqual({ company: 'Acme Robotics', title: 'Firmware Engineer' });
    const logo = new DOMParser().parseFromString(
      `<title>Careers</title><a class="main-header-logo"><img alt="Acme logo"></a>
       <div class="posting-header"><h2>Firmware Engineer</h2></div>`,
      'text/html',
    );
    expect(lever.getJobMeta(logo)).toEqual({ company: 'Acme', title: 'Firmware Engineer' });
  });
});

describe.each(FIXTURES)('fixtures/lever/%s', (name) => {
  const doc = page(name);
  const fields = fieldsOf(name);
  const byName = new Map(fields.map((f) => [fieldName(f), f]));

  it('is an application form', () => {
    expect(lever.isApplicationForm(doc)).toBe(true);
  });

  it('job meta', () => {
    expect(lever.getJobMeta(doc)).toEqual(META[name]);
  });

  it('finds the resume input; it is required (marked only by ✱)', () => {
    const input = lever.resumeInput(doc);
    expect(input?.name).toBe('resume');
    expect(byName.get('resume')).toMatchObject({ kind: 'file', label: 'Resume/CV', required: true });
  });

  it('collects every custom question with the right label, kind, required flag and options', () => {
    const cards = templates(doc);
    expect(cards.length).toBeGreaterThan(0);
    for (const [card, template] of cards) {
      template.fields.forEach((t, i) => {
        const id = `${card}[field${i}]`;
        const field = byName.get(id);
        expect(field, `${name}: ${id} (${t.text})`).toBeDefined();
        if (!field) return;
        expect(squash(field.label), id).toBe(cleanLabel(t.text));
        expect(field.kind, id).toBe(KINDS[t.type]);
        expect(field.required, `${id} required`).toBe(t.required);
        expect(field.multiple ?? false, `${id} multiple`).toBe(t.type === 'multiple-select');
        if (!t.options) return;
        const options =
          field.el instanceof HTMLSelectElement
            ? Array.from(field.el.options, (o) => (o.value === '' ? '' : squash(o.text))).filter(Boolean)
            : (field.options ?? []);
        expect(options, `${id} options`).toEqual(t.options.map((o) => squash(o.text)));
      });
    }
  });

  it('standard and EEO questions have their labels', () => {
    const present = Object.keys(STANDARD_LABELS).filter((n) => doc.querySelector(`form [name="${n}"]:not([type=hidden])`));
    expect(present.length).toBeGreaterThan(8);
    for (const n of present) expect(byName.get(n)?.label, n).toBe(STANDARD_LABELS[n]);
    expect(byName.get('name')?.required).toBe(true);
    expect(byName.get('email')).toMatchObject({ kind: 'text', required: true });
  });

  it('Current location is filled from Lever\'s suggestion list (free text is cleared on blur)', () => {
    const location = byName.get('location');
    expect(location?.suggestions?.item).toBe('.dropdown-location');
    expect(location?.suggestions?.list.className).toContain('dropdown-results');
    expect(fields.filter((f) => f.suggestions)).toHaveLength(1);
  });

  it('skips the "Custom" pronoun box and the hidden inputs', () => {
    expect(doc.querySelectorAll('form input[type=hidden]').length).toBeGreaterThan(3);
    for (const f of fields) {
      expect(f.el.id).not.toMatch(/^customPronouns/);
      expect(f.label).not.toBe('');
    }
  });
});

// 键是字段的 name；值是 matchField 用测试 profile 得到的 key，null = 不填（交给 Review / LLM 或我自己）。
// 文件框（简历）单独测
const EXPECTED: Record<Fixture, Record<string, string | null>> = {
  zoox: {
    name: 'personal.fullName',
    pronouns: null, // 多选
    email: 'personal.email',
    phone: 'personal.phone',
    location: 'personal.location.cityState',
    org: null, // adapter 认得出（当前公司），但测试 profile 没有在职的工作
    'urls[LinkedIn]': 'links.linkedin',
    'urls[Other]': null, // 不知道是哪个链接
    'cards[c62ec44a-0482-4f8f-9630-94a6aac1e3c3][field0]': null, // preferred first and last name：问的是全名，规则只有名字
    'cards[c62ec44a-0482-4f8f-9630-94a6aac1e3c3][field1]': null, // 出口管制，问答题
    'cards[c62ec44a-0482-4f8f-9630-94a6aac1e3c3][field2]': 'workAuth.needsSponsorshipFuture',
    'cards[c62ec44a-0482-4f8f-9630-94a6aac1e3c3][field3]': null, // how did you hear，多选
    'cards[c62ec44a-0482-4f8f-9630-94a6aac1e3c3][field4]': null, // 参加过哪场校园活动
    'eeo[gender]': 'eeo.gender',
    'eeo[race]': 'eeo.raceEthnicity',
    'eeo[veteran]': 'eeo.veteran', // 认得出，但选项里挑不出（见下）
  },
  palantir: {
    name: 'personal.fullName',
    email: 'personal.email',
    phone: 'personal.phone',
    location: 'personal.location.cityState',
    org: null,
    'urls[LinkedIn]': 'links.linkedin',
    'urls[GitHub]': 'links.github',
    'urls[Portfolio]': 'links.portfolio',
    'cards[a69a985a-eae9-4c14-90fb-b5a4b891523e][field0]': null, // 语言，多选
    'cards[a69a985a-eae9-4c14-90fb-b5a4b891523e][field1]': 'personal.preferredName', // Preferred Name | What would you like us to call you?
    'cards[a69a985a-eae9-4c14-90fb-b5a4b891523e][field2]': null, // 名字怎么念
    'cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field0]': 'workAuth.authorizedUS',
    'cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field1]': 'workAuth.needsSponsorshipFuture',
    'cards[3da58b41-acf5-40a1-945e-c7f047ef8050][field0]': 'education.0.school', // 3301 所学校的下拉
    'cards[a6197d84-549e-4a91-8bb0-6af972510013][field0]': 'preferences.howDidYouHear', // "how you heard about this opportunity"
    'cards[f30bc442-2120-4db9-b5ac-2f9bf563cad9][field0]': null, // 现在有没有安全许可（敏感，规则不认）
    'cards[f30bc442-2120-4db9-b5ac-2f9bf563cad9][field1]': null, // 能不能拿到安全许可
    'cards[ce72d538-c9ad-41f3-8e9a-618d40c82e3a][field0]': null, // 问答题
    'cards[ce72d538-c9ad-41f3-8e9a-618d40c82e3a][field1]': null, // Why Palantir
    'cards[73796cde-fc01-4758-9002-c85155f3503d][field0]': null, // AI 记录面试，同意类
    comments: null,
    'eeo[veteran]': 'eeo.veteran',
    'eeo[disability]': 'eeo.disability',
    // 残障表的签名栏：选了残障答案才出现（浏览器里那之前不收集），代签全名和今天的日期
    'eeo[disabilitySignature]': 'personal.fullName',
    'eeo[disabilitySignatureDate]': 'meta.today',
  },
  wealthfront: {
    opportunityLocationId: null, // 申请哪个办公室：由我选
    name: 'personal.fullName',
    email: 'personal.email',
    phone: 'personal.phone',
    location: 'personal.location.cityState',
    org: null,
    'urls[LinkedIn]': 'links.linkedin',
    'urls[Portfolio]': 'links.portfolio',
    'urls[Other]': null,
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field0]': null, // 是不是 Wealthfront 用户
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field1]': null, // Why Wealthfront
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field2]': 'preferences.howDidYouHear',
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field3]': null, // If other, please specify
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field4]': 'workAuth.needsSponsorshipFuture',
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field5]': null, // 最高学历：不一定是 education[0]
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field6]': null, // If other, please specify
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field7]': 'education.0.major',
    'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field8]': 'education.0.school', // Select2 包装的学校下拉
    'cards[e58800b0-134a-48c6-8fe6-092e52224c04][field0]': null, // 能不能用 Java 面试
    'cards[8e6f33b0-f769-4346-83ba-5a3a0de31cab][field0]': null, // 想去哪个办公室，多选
    'eeo[gender]': 'eeo.gender',
    'eeo[race]': 'eeo.raceEthnicity',
    'eeo[veteran]': 'eeo.veteran',
  },
};

describe.each(FIXTURES)('fixtures/lever/%s: adapter + fieldMatcher', (name) => {
  const fields = fieldsOf(name).filter((f) => f.kind !== 'file');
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

describe('Lever questions pick the right option', () => {
  const profile = testProfile();
  const pick = (name: Fixture, id: string) => {
    const field = fieldsOf(name).find((f) => fieldName(f) === id);
    const match = field && matchField(field, profile);
    expect(match, id).toBeDefined();
    if (!field?.options || !match) return undefined;
    const index = chooseOptionIndex(match, field.options);
    return index === undefined ? undefined : field.options[index];
  };

  it.each<[Fixture, string, string | undefined]>([
    ['zoox', 'cards[c62ec44a-0482-4f8f-9630-94a6aac1e3c3][field2]', 'No'],
    ['zoox', 'eeo[gender]', 'Female'],
    ['zoox', 'eeo[race]', 'Asian (Not Hispanic or Latino)'],
    // 选项是 "I am a veteran / I am not a veteran"：“不是受保护的退伍军人”不等于“不是退伍军人”，不猜
    ['zoox', 'eeo[veteran]', undefined],
    ['palantir', 'cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field0]', 'Yes'],
    ['palantir', 'cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field1]', 'No'],
    ['palantir', 'cards[3da58b41-acf5-40a1-945e-c7f047ef8050][field0]', 'University of California - Berkeley'],
    ['palantir', 'eeo[veteran]', 'I am not a protected veteran'],
    ['palantir', 'eeo[disability]', 'No, I do not have a disability and have not had one in the past'],
    // profile 写 "LinkedIn"，选项有 "LinkedIn Job Postings" 和 "LinkedIn Advertising"：选招聘帖那一项
    ['wealthfront', 'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field2]', 'LinkedIn Job Postings'],
    ['palantir', 'cards[a6197d84-549e-4a91-8bb0-6af972510013][field0]', 'LinkedIn'],
    ['wealthfront', 'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field4]', 'No'],
    ['wealthfront', 'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field8]', 'University of California - Berkeley'],
    ['wealthfront', 'eeo[race]', 'Asian (Not Hispanic or Latino)'],
  ])('%s %s → %s', (name, id, wanted) => {
    expect(pick(name, id)).toBe(wanted);
  });

});

describe('Lever resume parse', () => {
  it('only Current location waits for the resume parse (it rewrites the hidden selectedLocation)', () => {
    for (const name of FIXTURES) {
      const waiting = fieldsOf(name).filter((f) => f.afterResumeParse);
      expect(waiting.map(fieldName), name).toEqual(['location']);
    }
  });

  it('follows the "working" note Lever shows while it reads the resume', () => {
    const doc = load('zoox');
    const note = doc.querySelector<HTMLElement>('.resume-upload-working');
    expect(note).not.toBeNull();
    expect(lever.resumeParsing?.(doc)).toBe(false);
    if (note) note.style.display = 'inline'; // jQuery 的 show()
    expect(lever.resumeParsing?.(doc)).toBe(true);
    if (note) note.style.display = 'none'; // hide()
    expect(lever.resumeParsing?.(doc)).toBe(false);
  });
});

describe('Lever disability-form signature', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const signature = (id: string) => {
    const field = fieldsOf('palantir').find((f) => fieldName(f) === id);
    return { field, match: field && matchField(field, testProfile()) };
  };

  it('is labelled as a signature, and signed with my full name', () => {
    const { field, match } = signature('eeo[disabilitySignature]');
    expect(field?.label).toBe('Disability self-identification signature: Name');
    expect(match?.value).toEqual({ type: 'text', text: 'Ada Lovelace' });
  });

  it('is dated today as MM/DD/YYYY, like the placeholder', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 0, 5, 23, 30)); // 本地时间，月和日补零
    const { field, match } = signature('eeo[disabilitySignatureDate]');
    expect(field?.el.getAttribute('placeholder')).toBe('MM/DD/YYYY');
    expect(match?.value).toEqual({ type: 'text', text: '01/05/2026' });
  });
});

// 我自己的答案：不是退伍军人、race 填 "Chinese"、不是 Hispanic；how did you hear 的顺序
describe('Lever with my own answers', () => {
  const profile = testProfile((p) => {
    p.eeo = { ...p.eeo, hispanicLatino: 'No', race: 'Chinese', veteran: 'I am not a veteran' };
    p.preferences = { ...p.preferences, howDidYouHear: ['Company website', 'LinkedIn', 'Indeed', 'Job board', 'Other'] };
  });
  const pick = (name: Fixture, id: string) => {
    const field = fieldsOf(name).find((f) => fieldName(f) === id);
    const match = field && matchField(field, profile);
    if (!field?.options || !match) return undefined;
    const index = chooseOptionIndex(match, field.options);
    return index === undefined ? undefined : field.options[index];
  };

  it.each<[Fixture, string, string]>([
    // how did you hear，按我的顺序：公司官网 → LinkedIn → Indeed → job board → Other
    ['palantir', 'cards[a6197d84-549e-4a91-8bb0-6af972510013][field0]', 'Palantir Website'],
    ['wealthfront', 'cards[a1d93a51-fdfb-40d0-88bc-10dabbf56636][field2]', 'LinkedIn Job Postings'],
    ['zoox', 'eeo[veteran]', 'I am not a veteran'],
    ['wealthfront', 'eeo[veteran]', 'I am not a veteran'],
    // 不是退伍军人，自然也不是受保护的退伍军人
    ['palantir', 'eeo[veteran]', 'I am not a protected veteran'],
    // "Chinese" → "East Asian" → "Asian"，宽松匹配到 "Asian (Not Hispanic or Latino)"
    ['zoox', 'eeo[race]', 'Asian (Not Hispanic or Latino)'],
    ['wealthfront', 'eeo[race]', 'Asian (Not Hispanic or Latino)'],
  ])('%s %s → %s', (name, id, wanted) => {
    expect(pick(name, id)).toBe(wanted);
  });
});
