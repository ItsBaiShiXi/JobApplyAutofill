// @vitest-environment jsdom
// 粘贴导入（lib/queue/pasteJobs.ts）和岗位页的筛选、排序（lib/queue/view.ts）。公司和岗位都是编的，格式照 Duet 每天的推送。
import { describe, expect, it } from 'vitest';
import { parsePastedJobs } from '@/lib/queue/pasteJobs';
import { siteName } from '@/lib/queue/text';
import { matchesStatus, matchesText, sortJobs } from '@/lib/queue/view';
import type { QueueItem } from '@/utils/db';

const NOW = 1_800_000_000_000;
const GH = 'https://job-boards.greenhouse.io/acme/jobs/1';
const LEVER = 'https://jobs.lever.co/globex/1b2c3d4e-0000-4000-8000-000000000001';
const text = (value: string) => parsePastedJobs({ text: value }, NOW);
const html = (value: string) => parsePastedJobs({ html: value, text: 'plain text without links' }, NOW);

const ACME = {
  id: GH,
  url: GH,
  company: 'Acme',
  title: 'Engineer I, Software Test and Automation - New Grad (6218)',
  location: 'San Diego',
  ats: 'greenhouse',
  resumeId: 'resume-robotics',
  priority: 2,
  source: 'duet',
  status: 'queued',
  notes: 'San Diego，$77K–116K，列到 2027-01-25。要 Python。',
  addedAt: NOW,
};
const GLOBEX = {
  id: LEVER,
  url: `${LEVER}/apply`,
  company: 'Globex',
  title: 'Software Engineer, Entry Level',
  location: 'SF 或纽约',
  ats: 'lever',
  resumeId: 'resume-swe',
  priority: 2,
  source: 'duet',
  status: 'queued',
  notes: 'SF 或纽约，每周到岗 4 天，$115K–140K。',
  addedAt: NOW + 1,
};

describe('parsePastedJobs: Markdown', () => {
  it("reads Duet's daily message", () => {
    const result = text(
      [
        '今天最急的是 Acme 的测试岗。找到 2 个新岗位。',
        '',
        `1. [Acme · Engineer I, Software Test and Automation - New Grad (6218)](${GH})【投 Version B】San Diego，$77K–116K，列到 2027-01-25。要 Python。`,
        `2. **[Globex · Software Engineer, Entry Level](${LEVER})**【投 Version A】SF 或纽约，每周到岗 4 天，$115K–140K。`,
        '',
        '要我把哪个的简历改一下吗？',
      ].join('\n'),
    );
    expect(result).toEqual({ jobs: [ACME, GLOBEX], errors: [] });
  });

  it('keeps wrapped lines and inner lists with their job, and leaves out the text around the list', () => {
    const { jobs, errors } = text(
      [
        '- 说明：下面是今天的',
        `1. [Acme · Robotics Engineer](${GH})【投 Version B】Oakland，现场。`,
        '续一行',
        '   - 要 C++',
        `   - 主页 [Acme · About us](https://acme.example.com)`,
        '',
        '   缩进着的一段',
        '',
        '列表外面的话',
        `2. [Globex · SWE](${LEVER})`,
      ].join('\r\n'),
    );
    expect(errors).toEqual([]);
    expect(jobs.map((j) => [j.company, j.notes])).toEqual([
      ['Acme', 'Oakland，现场。\n续一行\n要 C++\n主页 Acme · About us\n缩进着的一段'],
      ['Globex', undefined],
    ]);
  });

  it('does not add the details of another list item to the job before it', () => {
    const { jobs } = text(`1. [Acme · SWE](${GH}) 好\n2. 今天没找到别的\n   - 都关了`);
    expect(jobs.map((j) => j.notes)).toEqual(['好']);
  });

  it('reads jobs that are not in a list, brackets in the title and parentheses in the link', () => {
    const { jobs } = text(
      `[Acme · Engineer \\[New Grad\\]](${GH}) first\n[Globex • SWE [2027]](https://example.com/jobs/a_(b)?x=1 "t") second`,
    );
    expect(jobs.map((j) => [j.company, j.title, j.url, j.notes])).toEqual([
      ['Acme', 'Engineer [New Grad]', GH, 'first'],
      ['Globex', 'SWE [2027]', 'https://example.com/jobs/a_(b)?x=1', 'second'],
    ]);
  });
});

describe('parsePastedJobs: copied from the page', () => {
  it('reads the list with its links, and not what is around it', () => {
    const result = html(
      `<meta charset="utf-8"><p>今天找到 2 个</p><ol>
        <li><p><a href="${GH}"><strong>Acme · Engineer I, Software Test and Automation - New Grad (6218)</strong></a>【投 Version B】San Diego，$77K–116K，列到 2027-01-25。要 Python。</p></li>
        <li><a href="${LEVER}">Globex · Software Engineer,
          Entry Level</a>【投 Version A】SF 或纽约，每周到岗 4 天，$115K–140K。</li>
      </ol><p>要我改简历吗？</p>`,
    );
    expect(result).toEqual({ jobs: [ACME, GLOBEX], errors: [] });
  });

  it('keeps inner lists and later paragraphs with their job', () => {
    const { jobs, errors } = html(
      `<ul><li><p><a href="${GH}">Acme · SWE</a></p><p>第二段</p><ul><li><a href="https://x.example.com">Acme · 官网</a></li></ul></li></ul><p>外面</p>`,
    );
    expect(errors).toEqual([]);
    expect(jobs.map((j) => [j.title, j.notes])).toEqual([['SWE', '第二段\nAcme · 官网']]);
  });

  it('falls back to the plain text when the copied page has no links', () => {
    const markdown = `1. [Acme · SWE](${GH})`;
    expect(parsePastedJobs({ html: `<pre>${markdown}</pre>`, text: markdown }, NOW).jobs).toHaveLength(1);
  });

  it('never runs or loads what is in the copied page', () => {
    const { jobs } = html(`<img src=x onerror="globalThis.hacked=1"><script>globalThis.hacked=1</script><a href="${GH}">Acme · SWE</a>`);
    expect(jobs).toHaveLength(1);
    expect((globalThis as { hacked?: number }).hacked).toBeUndefined();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('parsePastedJobs: what it does not guess', () => {
  it('reports jobs it cannot read by position, and still imports the others', () => {
    const { jobs, errors } = text(
      [
        '1. Initech · Data Engineer【投 Version A】无直链',
        `2. [Senior Engineer - Hooli](https://hooli.example.com/1)`,
        '3. [Evil · Nope](javascript:alert)',
        `4. [Acme · SWE](${GH})`,
        '5. 今天就这些',
      ].join('\n'),
    );
    expect(jobs.map((j) => j.company)).toEqual(['Acme']);
    expect(errors).toEqual([
      { index: 0, message: 'no link: "Initech · Data Engineer【投 Version A】无直链"' },
      { index: 1, message: 'could not tell the company from the title: "Senior Engineer - Hooli"' },
      { index: 2, message: 'url: must be an http(s) link' },
    ]);
  });

  it('leaves the resume and the location out when they are not clear', () => {
    const one = (details: string) => {
      const job = text(`1. [Acme · SWE](${GH})${details}`).jobs[0];
      return [job?.resumeId, job?.location, job?.notes];
    };
    expect(one('【投 Version A 或 Version B】Remote，好')).toEqual([undefined, 'Remote', '【投 Version A 或 Version B】Remote，好']);
    expect(one('【投 Version A】Remote 2027 起，好')).toEqual(['resume-swe', undefined, 'Remote 2027 起，好']);
    expect(one('【投 Version C】SF')).toEqual([undefined, undefined, '【投 Version C】SF']);
    expect(one('【投 Version A】$115K，SF')).toEqual(['resume-swe', undefined, '$115K，SF']);
    expect(one('【投 Version A】把邮件和 PDF 转成记录，再测试')).toEqual(['resume-swe', undefined, '把邮件和 PDF 转成记录，再测试']);
    expect(one('【投 Version B】El Segundo 到岗，$125K')).toEqual(['resume-robotics', 'El Segundo', 'El Segundo 到岗，$125K']);
    expect(one(' Version A is better')).toEqual([undefined, undefined, 'Version A is better']);
  });

  it('cuts very long notes instead of refusing the job', () => {
    expect(text(`1. [Acme · SWE](${GH}) ${'x'.repeat(5000)}`).jobs[0]?.notes).toHaveLength(2000);
  });

  it('says so when there is nothing to import', () => {
    for (const pasted of ['', 'hello', '[1, 2]', `see [the page](${GH})`, `see [Acme · SWE](${GH})`]) {
      expect(text(pasted)).toEqual({ jobs: [], errors: [{ index: -1, message: expect.stringMatching(/^no jobs found/) }] });
    }
  });
});

describe('parsePastedJobs: JSON', () => {
  const jobs = JSON.stringify([{ url: GH, company: 'Acme', title: 'SWE', resume: 'resume-swe', priority: 1 }], null, 2);

  it('takes the import format, alone or in a code block', () => {
    for (const pasted of [jobs, `今天的：\n\`\`\`json\n${jobs}\n\`\`\`\n完`]) {
      expect(text(pasted).jobs).toMatchObject([{ id: GH, company: 'Acme', resumeId: 'resume-swe', priority: 1, addedAt: NOW }]);
    }
    expect(text('[{ broken').errors).toEqual([{ index: -1, message: 'the file is not valid JSON' }]);
  });
});

describe('jobs page: filter and sort', () => {
  const item = (id: number, over: Partial<QueueItem>): QueueItem => ({
    id: `https://example.com/${id}`,
    url: `https://www.example.com/${id}`,
    company: 'Acme',
    title: 'SWE',
    ats: 'other',
    priority: 2,
    source: 'duet',
    status: 'queued',
    addedAt: id,
    ...over,
  });

  it('To do leaves out what is finished', () => {
    const statuses = ['queued', 'opened', 'filled', 'submitted', 'skipped', 'error'] as const;
    expect(statuses.filter((status) => matchesStatus(item(1, { status }), 'todo'))).toEqual(['queued', 'opened', 'filled', 'error']);
    expect(statuses.filter((status) => matchesStatus(item(1, { status }), 'all'))).toHaveLength(6);
    expect(statuses.filter((status) => matchesStatus(item(1, { status }), 'skipped'))).toEqual(['skipped']);
  });

  it('search needs every word, anywhere in the job', () => {
    const job = item(1, { company: 'Globex', location: 'San Jose', notes: '要 Rust' });
    expect(['', ' ', 'globex', 'RUST san', 'swe  jose '].map((q) => matchesText(job, q))).toEqual([true, true, true, true, true]);
    expect(['acme', 'rust boston', 'undefined'].map((q) => matchesText(job, q))).toEqual([false, false, false]);
  });

  it('sorts by a column; equal ones and no column keep the Open next order', () => {
    const jobs = [
      item(2, { company: 'Acme', title: 'Backend', status: 'submitted' }),
      item(1, { company: 'Globex' }),
      item(3, { company: 'acme', priority: 1, status: 'filled' }),
    ];
    const order = (sort?: Parameters<typeof sortJobs>[1]) => sortJobs(jobs, sort).map((j) => j.addedAt);
    expect(order()).toEqual([3, 1, 2]);
    expect(order({ key: 'company', descending: false })).toEqual([2, 3, 1]);
    expect(order({ key: 'priority', descending: true })).toEqual([1, 2, 3]);
    expect(order({ key: 'status', descending: false })).toEqual([1, 3, 2]);
    expect(order({ key: 'added', descending: true })).toEqual([3, 2, 1]);
    expect(jobs.map((j) => j.addedAt)).toEqual([2, 1, 3]); // 原来的数组不动
  });

  it('names the site', () => {
    expect(siteName(item(1, {}))).toBe('example.com');
    expect(siteName(item(1, { ats: 'greenhouse' }))).toBe('Greenhouse');
  });
});
