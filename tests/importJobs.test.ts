// 导入岗位 JSON（lib/queue/importJobs.ts）和 side panel 上的导入结果文字（lib/queue/text.ts）。
import { describe, expect, it } from 'vitest';
import { applyUrl, DEFAULT_PRIORITY, MAX_JOBS, parseJobsFile } from '@/lib/queue/importJobs';
import { importErrorLines, importSummary } from '@/lib/queue/text';

const NOW = 1_800_000_000_000;
const parse = (jobs: unknown) => parseJobsFile(JSON.stringify(jobs), NOW);
const job = (overrides: Record<string, unknown> = {}) => ({
  url: 'https://job-boards.greenhouse.io/acme/jobs/1234567',
  company: 'Acme',
  title: 'Software Engineer, New Grad',
  ...overrides,
});

describe('parseJobsFile', () => {
  it('turns the agreed format into queue items', () => {
    const { jobs, errors } = parse([
      job({ location: 'San Francisco, CA', resume: 'resume-swe', priority: 1, notes: '要求 Go' }),
    ]);
    expect(errors).toEqual([]);
    expect(jobs).toEqual([
      {
        id: 'https://job-boards.greenhouse.io/acme/jobs/1234567',
        url: 'https://job-boards.greenhouse.io/acme/jobs/1234567',
        company: 'Acme',
        title: 'Software Engineer, New Grad',
        location: 'San Francisco, CA',
        ats: 'greenhouse',
        resumeId: 'resume-swe',
        priority: 1,
        source: 'duet',
        status: 'queued',
        notes: '要求 Go',
        addedAt: NOW,
      },
    ]);
  });

  it('fills in what was left out; null and empty text count as not given; extra fields are ignored', () => {
    const { jobs, errors } = parse([
      job({ location: null, resume: '', notes: '   ', priority: null, salary: '$200k', company: '  Acme  ' }),
    ]);
    expect(errors).toEqual([]);
    expect(jobs[0]).toEqual({
      id: 'https://job-boards.greenhouse.io/acme/jobs/1234567',
      url: 'https://job-boards.greenhouse.io/acme/jobs/1234567',
      company: 'Acme',
      title: 'Software Engineer, New Grad',
      ats: 'greenhouse',
      priority: DEFAULT_PRIORITY,
      source: 'duet',
      status: 'queued',
      addedAt: NOW,
    });
  });

  it('opens the application form: Lever gets /apply, Ashby gets /application', () => {
    const { jobs } = parse([
      job({ url: 'https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000001' }),
      job({ url: 'https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000002/apply' }),
      job({ url: 'https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000003?utm_source=duet' }),
      job({ url: 'https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000004/application' }),
      job({ url: 'https://careers.example.com/jobs/42' }),
    ]);
    expect(jobs.map((j) => [j.url, j.ats])).toEqual([
      ['https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000001/apply', 'lever'],
      ['https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000002/apply', 'lever'],
      ['https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000003/application?utm_source=duet', 'ashby'],
      ['https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000004/application', 'ashby'],
      ['https://careers.example.com/jobs/42', 'other'],
    ]);
    // id 是 jobKey：和这个岗位的投递记录对得上（跟踪参数、/apply 不算）
    expect(jobs[0]?.id).toBe('https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000001');
    expect(jobs[2]?.id).toBe('https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000003');
  });

  it('keeps the file order for jobs with the same priority', () => {
    const { jobs } = parse([job({ title: 'A' }), job({ title: 'B', url: 'https://job-boards.greenhouse.io/acme/jobs/2' })]);
    expect(jobs.map((j) => [j.title, j.addedAt])).toEqual([
      ['A', NOW],
      ['B', NOW + 1],
    ]);
  });

  it('reports each bad job by position and still imports the good ones', () => {
    const { jobs, errors } = parse([
      job({ url: 'javascript:alert(1)' }),
      job({ url: 'file:///C:/jobs.html' }),
      job({ url: '/acme/jobs/1' }),
      job({ company: '' }),
      { url: 'https://job-boards.greenhouse.io/acme/jobs/9', company: 'Acme' },
      job({ priority: 0 }),
      job({ priority: 1.5 }),
      'not a job',
      job(),
    ]);
    expect(jobs).toHaveLength(1);
    expect(errors.map((e) => e.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(errors[0]?.message).toBe('url: must be an http(s) link');
    expect(errors[3]?.message).toMatch(/^company: /);
    expect(errors[4]?.message).toMatch(/^title: /);
    expect(errors[5]?.message).toMatch(/^priority: /);
    expect(errors[7]?.message).toMatch(/^job: /);
  });

  it('rejects a file that is not a JSON array of jobs', () => {
    expect(parseJobsFile('{not json', NOW)).toEqual({ jobs: [], errors: [{ index: -1, message: 'the file is not valid JSON' }] });
    expect(parse({ jobs: [job()] }).errors).toEqual([{ index: -1, message: 'expected a JSON array of jobs' }]);
    expect(parse(Array.from({ length: MAX_JOBS + 1 }, () => job())).errors[0]?.message).toMatch(/^too many jobs/);
  });
});

describe('applyUrl', () => {
  it('leaves Greenhouse links and unknown pages alone', () => {
    expect(applyUrl('https://job-boards.greenhouse.io/acme/jobs/1')).toBe('https://job-boards.greenhouse.io/acme/jobs/1');
    expect(applyUrl('https://jobs.lever.co/acme')).toBe('https://jobs.lever.co/acme'); // 公司首页，不是岗位
    expect(applyUrl('https://example.com/acme/42')).toBe('https://example.com/acme/42');
  });
});

describe('import summary', () => {
  it('says what was added, what was already there and what could not be read', () => {
    expect(importSummary({ added: 5, alreadyApplied: 0, duplicates: 0 }, [])).toBe('Added 5.');
    expect(importSummary({ added: 3, alreadyApplied: 1, duplicates: 2 }, [{ index: 3, message: 'url: bad' }])).toBe(
      'Added 3 · already applied 1 · already in the queue 2 · not imported 1.',
    );
    expect(importSummary(undefined, [{ index: 0, message: 'url: bad' }])).toBe('Added 0 · not imported 1.');
    expect(importSummary(undefined, [{ index: -1, message: 'the file is not valid JSON' }])).toBe(
      'Nothing imported: the file is not valid JSON.',
    );
  });

  it('lists the bad jobs counting from 1, at most ten', () => {
    expect(importErrorLines([{ index: 3, message: 'url: must be an http(s) link' }])).toEqual([
      'Job 4: url: must be an http(s) link',
    ]);
    const many = Array.from({ length: 12 }, (_, index) => ({ index, message: 'bad' }));
    expect(importErrorLines(many)).toHaveLength(11);
    expect(importErrorLines(many).at(-1)).toBe('…and 2 more');
  });
});
