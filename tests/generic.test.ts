// @vitest-environment jsdom
// Generic 兜底对照 fixtures/generic/ 的真实页面（Workable、JazzHR、Breezy）：每道题的题目、类型、必填、选项，
// 和 adapter + fieldMatcher 的结论逐题写明；再用小页面测各条补丁（跳过页头页脚 / 验证码、勾选框后面的文字、
// 没有 fieldset 的组、只用星号的必填、ARIA 单选、Yes/No 勾选框、简历框、岗位信息）。
// jsdom 不读 CSS：页面靠 class 藏起来的框（JazzHR 的 “Paste resume” 文本框）在这里看得见，在 Chrome 里看不见。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generic } from '@/lib/adapters/generic';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { currentValue } from '@/lib/fill/fillForm';
import { chooseOptionIndex, matchField } from '@/lib/mapping/fieldMatcher';
import { testProfile } from './testProfile';

const FIXTURES = ['workable-crazymaple', 'jazzhr-h2oai', 'breezy-lava'] as const;
type Fixture = (typeof FIXTURES)[number];

const load = (name: Fixture) =>
  new DOMParser().parseFromString(readFileSync(`fixtures/generic/${name}.html`, 'utf8'), 'text/html');

function page(html: string, head = ''): Document {
  return new DOMParser().parseFromString(`<!doctype html><html><head>${head}</head><body>${html}</body></html>`, 'text/html');
}

/** 题目前 50 个字，表里好写 */
const short = (label: string) => label.slice(0, 50);

type Expected = {
  label: string;
  kind: FieldDescriptor['kind'];
  required: boolean;
  /** fieldMatcher 认出来的 profile key；undefined = 规则不答（交给我或 Phase 3） */
  key?: string;
  options?: string[];
  multiple?: true;
  /** 选项是 ARIA role=radio（Workable），不是原生 radio */
  aria?: true;
};

const EXPECTED: Record<Fixture, Expected[]> = {
  'workable-crazymaple': [
    { label: 'First name', kind: 'text', required: true, key: 'personal.firstName' },
    { label: 'Last name', kind: 'text', required: true, key: 'personal.lastName' },
    { label: 'Email', kind: 'text', required: true, key: 'personal.email' },
    { label: 'Headline', kind: 'text', required: false },
    { label: 'Phone', kind: 'text', required: true, key: 'personal.phone' },
    { label: 'Address', kind: 'text', required: false }, // 街道地址：规则不猜
    { label: 'Have you previously applied to Crazy Maple Studio ', kind: 'combobox', required: false },
    { label: 'Have you ever been employed by Crazy Maple Studio ', kind: 'combobox', required: false },
    { label: 'If offered a position with Crazy Maple Studio, wou', kind: 'text', required: true },
    { label: 'U.S. Applicants Only (Required): Do you currently ', kind: 'text', required: true },
    { label: 'Do you have any relatives or personal relationship', kind: 'text', required: true },
    { label: 'Were you referred to this position by a current em', kind: 'text', required: true },
    { label: 'Summary', kind: 'textarea', required: false },
    { label: 'Resume Choose file', kind: 'file', required: true },
    { label: 'Cover letter', kind: 'textarea', required: false },
    {
      label: 'Have you shipped at least one mobile application t',
      kind: 'radio',
      required: true,
      aria: true,
      options: [
        'Yes — at least one publicly released app',
        'I have built mobile apps but have not shipped one',
        'No mobile app development experience',
      ],
    },
    {
      label: 'Have you integrated an LLM or generative AI model ',
      kind: 'radio',
      required: true,
      aria: true,
      options: [
        'Yes — in a production application',
        'Yes — in a functional prototype or personal project',
        'I have experimented with AI APIs but have not built an application',
        'No hands-on experience yet',
      ],
    },
    { label: 'This role may occasionally require evening availab', kind: 'textarea', required: true },
    { label: 'Briefly describe a project you’ve worked on that y', kind: 'textarea', required: true },
    { label: 'Are you fluent in both Mandarin Chinese and Englis', kind: 'radio', required: true, aria: true, options: ['YES', 'NO'] },
  ],
  'jazzhr-h2oai': [
    { label: 'First Name', kind: 'text', required: true, key: 'personal.firstName' },
    { label: 'Last Name', kind: 'text', required: true, key: 'personal.lastName' },
    { label: 'Email Address', kind: 'text', required: true, key: 'personal.email' },
    { label: 'Phone', kind: 'text', required: true, key: 'personal.phone' },
    { label: 'Address', kind: 'text', required: true },
    { label: 'City', kind: 'text', required: false, key: 'personal.location.city' },
    { label: 'State/Province', kind: 'text', required: false, key: 'personal.location.state' },
    { label: 'Postal', kind: 'text', required: false, key: 'personal.location.zip' },
    { label: 'Resume', kind: 'file', required: true },
    // 这两个文本框在 Chrome 里是藏着的（点 “Paste resume” 才出来），jsdom 不读 CSS 才看得见
    { label: 'Paste your resume here or Attach resume file', kind: 'textarea', required: false },
    { label: '', kind: 'textarea', required: false },
    { label: 'LinkedIn Profile URL', kind: 'text', required: true, key: 'links.linkedin' },
    { label: 'Desired salary', kind: 'text', required: true }, // 薪资：不填
    { label: 'Please provide your city and state of residence', kind: 'text', required: true },
    { label: 'Do you have professional, internship or project ex', kind: 'select', required: true },
    {
      label: 'How many years of professional software engineerin',
      kind: 'checkbox',
      required: true,
      multiple: true,
      options: ['0-2 years', '2-5 years', '5+ years'],
    },
    { label: 'Have you built web applications with React and Typ', kind: 'select', required: true },
    { label: 'Have you deployed or run applications using Docker', kind: 'select', required: true },
    { label: 'Have you built or maintained CI/CD pipelines (e.g.', kind: 'select', required: true },
    { label: 'Are you comfortable working day to day in a Linux ', kind: 'select', required: true },
    { label: 'Briefly describe a service or feature you personal', kind: 'textarea', required: true },
    { label: 'Do you hold an active U.S. government Public Trust', kind: 'select', required: true },
    { label: 'Have you worked in regulated or air-gapped environ', kind: 'select', required: true },
    { label: 'Do you have machine learning or AI experience in p', kind: 'select', required: true },
    // 敏感题：选项是签证类型，规则认不出这种问法，不答
    { label: 'What is your current U.S. work authorization statu', kind: 'select', required: true },
  ],
  'breezy-lava': [
    // 行内 display:none 的文件框：jsdom 没有 checkVisibility 才收得到，Chromium 里不收（adapters.spec.ts）
    { label: 'Upload Resume* Use My Indeed Resume Apply Using Li', kind: 'file', required: true },
    { label: 'Full Name', kind: 'text', required: true, key: 'personal.fullName' },
    { label: 'Email Address', kind: 'text', required: true, key: 'personal.email' },
    { label: 'Phone Number', kind: 'text', required: true, key: 'personal.phone' },
    // 短信同意：题目是框后面的那段话（前面那句 “A phone number is required” 是电话的报错）；同意类不答
    { label: 'By providing your phone number you agree to receiv', kind: 'checkbox', required: false },
    { label: 'Address', kind: 'text', required: true },
    { label: 'Experience Summary', kind: 'textarea', required: true },
    { label: 'Cover Letter', kind: 'textarea', required: false },
    { label: 'What excites you about Lava?', kind: 'textarea', required: true },
    // Yes / No 两个勾选框：按单选题答
    {
      label: 'Are you legally authorized to work in the United S',
      kind: 'radio',
      required: true,
      key: 'workAuth.authorizedUS',
      options: ['Yes', 'No'],
    },
    { label: "At Lava, we're focused on building a strong, close", kind: 'radio', required: true, options: ['Yes', 'No'] },
  ],
};

const META: Record<Fixture, { company: string; title: string; location?: string; jd?: string }> = {
  // og:title 是 “岗位 - 公司”
  'workable-crazymaple': { company: 'Crazy Maple Studio', title: 'Software Engineer, Full Stack' },
  // JSON-LD 的 JobPosting
  'jazzhr-h2oai': { company: 'h2o.ai', title: 'Software Engineer', location: 'Atlanta, GA', jd: 'H2O.ai is on a mission' },
  // 只有 <title>，没有公司名（真实页面上用网址里的域名，DOMParser 出来的文档没有网址）
  'breezy-lava': { company: '', title: 'Software Engineer' },
};

const RESUME_INPUT: Record<Fixture, string> = {
  'workable-crazymaple': 'input#input_files_input_CzyrZKSGmyN5eKel',
  'jazzhr-h2oai': 'input#resumator-resume-value',
  'breezy-lava': 'input[name=cResume]',
};

describe('generic', () => {
  it('is used for any URL: only injected when I click "Fill this page"', () => {
    expect(generic.detect(new URL('https://apply.workable.com/acme/j/1/apply/'), page(''))).toBe(true);
  });

  it('a page with fewer than two questions is not an application form', () => {
    expect(generic.isApplicationForm(page('<label>Email <input type="email" name="email"></label>'))).toBe(false);
    expect(generic.isApplicationForm(page('<p>About the job</p>'))).toBe(false);
  });
});

describe.each(FIXTURES)('fixtures/generic/%s', (name) => {
  const doc = load(name);
  const fields = generic.collectFields(doc);

  it('is an application form', () => {
    expect(generic.isApplicationForm(doc)).toBe(true);
  });

  it('every question has the right label, kind, required flag, options and profile key, in page order', () => {
    const profile = testProfile();
    const actual = fields.map((f): Expected => {
      const key = matchField(f, profile)?.key;
      return {
        label: short(f.label),
        kind: f.kind,
        required: f.required,
        ...(key ? { key } : {}),
        ...((f.kind === 'radio' || f.multiple) && f.options ? { options: f.options } : {}),
        ...(f.multiple ? { multiple: true as const } : {}),
        ...(f.buttons ? { aria: true as const } : {}),
      };
    });
    expect(actual).toEqual(EXPECTED[name].map((e) => ({ ...e, label: short(e.label) })));
  });

  it('job meta', () => {
    const meta = generic.getJobMeta(doc);
    const { jd, ...expected } = META[name];
    expect({ company: meta.company, title: meta.title, ...(meta.location ? { location: meta.location } : {}) }).toEqual(
      expected,
    );
    if (jd) expect(meta.jdText).toMatch(new RegExp(`^${jd}`));
    else expect(meta.jdText).toBeUndefined();
  });

  it('finds the resume input', () => {
    expect(generic.resumeInput(doc)).toBe(doc.querySelector(RESUME_INPUT[name]));
  });

  it('skips the captcha response box and the page header search', () => {
    const names = fields.map((f) => f.el.getAttribute('name') ?? '');
    expect(names).not.toContain('g-recaptcha-response');
  });
});

describe('real answers on the fixtures', () => {
  it('Breezy: "legally authorized" is answered Yes, as a single choice', () => {
    const doc = load('breezy-lava');
    const field = generic.collectFields(doc).find((f) => f.label.startsWith('Are you legally authorized'));
    if (!field) throw new Error('question not found');
    const match = matchField(field, testProfile());
    if (!match) throw new Error('no match');
    expect(chooseOptionIndex(match, field.options ?? [])).toBe(0);
    expect(field.inputs?.map((input) => input.type)).toEqual(['checkbox', 'checkbox']);
  });

  it('JazzHR: the "-- No answer --" default is no answer, so the questions are not skipped as already answered', () => {
    // 真实页面上曾把这 9 道下拉题（包括工作授权身份）当成“已有答案”跳过，Review 里看不到
    const selects = generic.collectFields(load('jazzhr-h2oai')).filter((f) => f.kind === 'select');
    expect(selects).toHaveLength(9);
    expect(selects.map((f) => f.options?.[0])).toEqual(Array(9).fill('-- No answer --'));
    expect(selects.map(currentValue)).toEqual(Array(9).fill(undefined));
  });
});

describe('skips what is not a question', () => {
  it('passwords, search boxes, captcha responses, cookie settings, header and footer boxes', () => {
    const doc = page(`
      <header><form role="search"><label>Search jobs <input name="q"></label></form></header>
      <nav><label>Jump to <input name="jump"></label></nav>
      <div id="onetrust-consent-sdk"><label><input type="checkbox" name="perf"> Performance cookies</label></div>
      <form>
        <label>Email <input type="email" name="email"></label>
        <label>Password <input type="password" name="password"></label>
        <label>Search <input type="search" name="s"></label>
        <textarea name="g-recaptcha-response"></textarea>
        <textarea name="h-captcha-response"></textarea>
        <header><label>Name <input name="name"></label></header>
      </form>
      <footer><label>Subscribe <input type="email" name="newsletter"></label></footer>`);
    expect(generic.collectFields(doc).map((f) => f.el.getAttribute('name'))).toEqual(['email', 'name']);
  });
});

describe('labels', () => {
  it('a checkbox without a <label> is labelled by the text after it, not the error message before it', () => {
    const doc = page(`
      <h3>Phone</h3><input name="phone" required><span class="error">A phone number is required</span>
      <ul><li><input type="checkbox" name="sms"><span>I agree to receive text messages</span></li></ul>`);
    const sms = generic.collectFields(doc).find((f) => f.el.getAttribute('name') === 'sms');
    expect(sms?.label).toBe('I agree to receive text messages');
  });

  it('a checkbox with its own <label> keeps it', () => {
    const doc = page(`
      <p>Other text</p><input type="checkbox" id="c" name="c"><label for="c">I confirm</label>
      <label>Email <input name="email"></label>`);
    expect(generic.collectFields(doc)[0]?.label).toBe('I confirm');
  });

  it('a group without a fieldset: the question is the heading before it, each option the text after its box', () => {
    const doc = page(`
      <label>Email <input name="email"></label>
      <div><h3>Willing to relocate?<span class="required">*</span></h3>
        <ul><li><input type="radio" name="relo" value="1"><span>Yes</span></li>
            <li><input type="radio" name="relo" value="2"><span>No</span></li></ul></div>`);
    const relo = generic.collectFields(doc)[1];
    expect(relo).toMatchObject({ label: 'Willing to relocate?', kind: 'radio', options: ['Yes', 'No'], required: true });
    expect(relo?.el.tagName).toBe('UL');
  });
});

describe('checkbox groups', () => {
  it('a same-name Yes / No pair is a single choice; three options stay a multi-select', () => {
    const doc = page(`
      <h3>Are you 18 or older?</h3>
      <ul><li><input type="checkbox" name="q1"><span>Yes</span></li><li><input type="checkbox" name="q1"><span>No</span></li></ul>
      <h3>Which languages?</h3>
      <ul><li><input type="checkbox" name="q2"><span>Go</span></li><li><input type="checkbox" name="q2"><span>Rust</span></li>
          <li><input type="checkbox" name="q2"><span>Python</span></li></ul>`);
    const [adult, languages] = generic.collectFields(doc);
    expect(adult).toMatchObject({ label: 'Are you 18 or older?', kind: 'radio', options: ['Yes', 'No'] });
    expect(adult?.multiple).toBeUndefined();
    expect(languages).toMatchObject({ label: 'Which languages?', kind: 'checkbox', multiple: true });
  });

  it('a run of differently-named checkboxes under a question label becomes one multi-select (JazzHR)', () => {
    const doc = page(`
      <label>Email <input name="email"></label>
      <div class="form-group"><label class="control-label">Years of experience?<i>*</i></label>
        <input type="hidden" name="answer">
        <label><input type="checkbox" name="y1">0-2</label><label><input type="checkbox" name="y2">2-5</label>
      </div>`);
    const years = generic.collectFields(doc)[1];
    expect(years).toMatchObject({ label: 'Years of experience?', kind: 'checkbox', multiple: true, required: true });
    expect(years?.options).toEqual(['0-2', '2-5']);
    expect(years?.inputs?.map((i) => i.name)).toEqual(['y1', 'y2']);
  });

  it('side-by-side consent boxes with no question before them stay separate', () => {
    const doc = page(`
      <label>Email <input name="email"></label>
      <div><label><input type="checkbox" name="terms">I agree to the terms</label>
           <label><input type="checkbox" name="sms">I agree to text messages</label></div>`);
    expect(generic.collectFields(doc).map((f) => f.label)).toEqual([
      'Email',
      'I agree to the terms',
      'I agree to text messages',
    ]);
  });
});

describe('required', () => {
  it('a star in the label counts, even without the required attribute (JazzHR)', () => {
    const doc = page(`
      <label for="a">First Name<i class="asterisk">*</i></label><input id="a" name="a">
      <label for="b">Nickname</label><input id="b" name="b">
      <h3><span>Full Name</span><span class="required" aria-hidden="true">*</span></h3><input name="c">`);
    expect(generic.collectFields(doc).map((f) => [f.label, f.required])).toEqual([
      ['First Name', true],
      ['Nickname', false],
      ['Full Name', true],
    ]);
  });
});

describe('ARIA radio groups (Workable)', () => {
  const html = `
    <label>Email <input name="email"></label>
    <span id="q"><strong>Are you fluent in Mandarin?</strong></span>
    <fieldset role="radiogroup" aria-labelledby="q">
      <div role="radio" aria-checked="false" aria-required="true" aria-labelledby="q yes-label">
        <label><input type="radio" name="f" value="true" aria-hidden="true"><span id="yes-label">YES</span></label>
      </div>
      <div role="radio" aria-checked="false" aria-required="true" aria-labelledby="q no-label">
        <label><input type="radio" name="f" value="false" aria-hidden="true"><span id="no-label">NO</span></label>
      </div>
    </fieldset>`;

  it('the role=radio elements are the options; the hidden native radios are not collected again', () => {
    const fields = generic.collectFields(page(html));
    expect(fields).toHaveLength(2);
    const fluent = fields[1];
    expect(fluent).toMatchObject({ label: 'Are you fluent in Mandarin?', kind: 'radio', required: true, options: ['YES', 'NO'] });
    expect(fluent?.buttons?.map((b) => b.getAttribute('role'))).toEqual(['radio', 'radio']);
    expect(fluent?.inputs).toBeUndefined();
  });

  it('a radiogroup of visible native radios is collected once, as native radios', () => {
    const doc = page(`
      <label>Email <input name="email"></label>
      <fieldset role="radiogroup"><legend>Relocate?</legend>
        <label><input type="radio" name="r" value="y">Yes</label><label><input type="radio" name="r" value="n">No</label>
      </fieldset>`);
    const fields = generic.collectFields(doc);
    expect(fields).toHaveLength(2);
    expect(fields[1]).toMatchObject({ label: 'Relocate?', kind: 'radio', options: ['Yes', 'No'] });
    expect(fields[1]?.buttons).toBeUndefined();
  });
});

describe('resume input', () => {
  it.each([
    ['<label for="r">Resume/CV</label><input type="file" id="r">', 'r'],
    ['<input type="file" id="x" name="cResume" style="display:none">', 'x'],
    ['<input type="file" id="x" data-ui="resume">', 'x'],
    ['<input type="file" id="cv-upload">', 'cv-upload'],
    ['<label for="c">Cover letter</label><input type="file" id="c"><label for="r">Résumé</label><input type="file" id="r">', 'r'],
  ])('%s', (html, id) => {
    expect(generic.resumeInput(page(html))?.id).toBe(id);
  });

  it.each([
    '<label for="c">Cover letter</label><input type="file" id="c">',
    '<label for="t">Transcript</label><input type="file" id="t">',
    '<input type="file" id="upload">',
    '<input type="file" name="resume_cover_letter">',
    '<footer><label>Resume <input type="file"></label></footer>',
  ])('not guessed: %s', (html) => {
    expect(generic.resumeInput(page(html))).toBeNull();
  });
});

describe('job meta', () => {
  const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

  it('JSON-LD JobPosting inside @graph, with a typed array, entities and a remote job', () => {
    const doc = page(
      '',
      ld({
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'Organization', name: 'Ignored' },
          {
            '@type': ['JobPosting'],
            title: 'R&amp;D Engineer',
            hiringOrganization: 'Acme &amp; Co',
            jobLocationType: 'TELECOMMUTE',
            description: '<p>Build <b>robots</b>.</p><p>Ship them.</p>',
          },
        ],
      }),
    );
    expect(generic.getJobMeta(doc)).toEqual({
      company: 'Acme & Co',
      title: 'R&D Engineer',
      location: 'Remote',
      jdText: 'Build robots. Ship them.',
    });
  });

  it('several job locations', () => {
    const place = (city: string, region: string) => ({ '@type': 'Place', address: { addressLocality: city, addressRegion: region } });
    const doc = page(
      '',
      ld({ '@type': 'JobPosting', title: 'SWE', hiringOrganization: { name: 'Acme' }, jobLocation: [place('Austin', 'TX'), place('Boston', 'MA')] }),
    );
    expect(generic.getJobMeta(doc)).toMatchObject({ company: 'Acme', title: 'SWE', location: 'Austin, TX; Boston, MA' });
  });

  it('broken JSON-LD is ignored; falls back to og:title and og:site_name', () => {
    const doc = page(
      '',
      '<script type="application/ld+json">{not json</script>' +
        '<meta property="og:title" content="Data Engineer | Careers"><meta property="og:site_name" content="Globex">' +
        '<title>ignored</title>',
    );
    expect(generic.getJobMeta(doc)).toEqual({ company: 'Globex', title: 'Data Engineer' });
  });

  it('falls back to the page title "job - company - Application"', () => {
    const doc = page('', '<title>Backend Engineer – Initech – Job Application</title>');
    expect(generic.getJobMeta(doc)).toEqual({ company: 'Initech', title: 'Backend Engineer' });
  });
});
