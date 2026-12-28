// applications.csv：列、排序、本地时间、CSV 转义、防公式注入、BOM；从 IndexedDB 读全部投递记录。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { applicationsCsv, CSV_COLUMNS, localDateTime } from '@/lib/queue/exportCsv';
import { exportSummary } from '@/lib/queue/text';
import {
  listApplications,
  markSubmitted,
  resetDbConnectionForTests,
  upsertApplication,
  type ApplicationRecord,
} from '@/utils/db';

// 本地时间（测试在哪个时区跑都一样）
const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).getTime();

const record = (overrides: Partial<ApplicationRecord> = {}): ApplicationRecord => ({
  id: 'https://job-boards.greenhouse.io/acme/jobs/1',
  url: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1&validityToken=secret',
  company: 'Acme',
  companyKey: 'acme',
  title: 'Robotics Software Engineer',
  ats: 'greenhouse',
  resumeId: 'resume-robotics',
  createdAt: at(2026, 12, 20, 9, 5),
  updatedAt: at(2026, 12, 20, 9, 5),
  filledFields: 12,
  unfilledLabels: ['Salary expectations', 'Why Acme?'],
  llmAnswers: [],
  status: 'filled',
  ...overrides,
});

/** 去掉 BOM，按 CRLF 切行 */
const lines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('applicationsCsv', () => {
  it('writes a header and one row per application, oldest first, in local time', () => {
    const csv = applicationsCsv([
      record({
        id: 'https://jobs.lever.co/zoox/6efb15a8-ebe0-4ffc-bcc6-1d8f8375dbee',
        url: 'https://jobs.lever.co/zoox/6efb15a8-ebe0-4ffc-bcc6-1d8f8375dbee/apply?lever-source=x',
        company: 'Zoox',
        title: 'Perception Engineer',
        ats: 'lever',
        createdAt: at(2026, 12, 21, 14, 30),
        status: 'submitted',
        submittedAt: at(2026, 12, 21, 15, 2),
        unfilledLabels: [],
      }),
      record(),
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true); // Excel 按 UTF-8 读
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(lines(csv)).toEqual([
      CSV_COLUMNS.join(','),
      'Acme,Robotics Software Engineer,https://job-boards.greenhouse.io/acme/jobs/1,greenhouse,resume-robotics,filled,2026-12-20 09:05,,2,Salary expectations | Why Acme?,,,',
      'Zoox,Perception Engineer,https://jobs.lever.co/zoox/6efb15a8-ebe0-4ffc-bcc6-1d8f8375dbee,lever,resume-robotics,submitted,2026-12-21 14:30,2026-12-21 15:02,0,,,,',
      '',
    ]);
    expect(CSV_COLUMNS).toEqual(['company', 'title', 'url', 'ats', 'resume', 'status', 'filledAt', 'submittedAt', 'unfilled_count', 'unfilled', 'source', 'notes', 'progress']);
  });

  it('uses the job key, not the page address (no tracking parameters or embed tokens)', () => {
    expect(applicationsCsv([record()])).not.toContain('validityToken');
  });

  it('quotes commas, quotes and line breaks', () => {
    const csv = applicationsCsv([record({ company: 'Acme, Inc.', title: 'Engineer, "Robotics"\nBay Area' })]);
    // 引号里的换行原样留着（按 CRLF 切行时它还在这一行里）
    expect(lines(csv)[1]).toBe(
      '"Acme, Inc.","Engineer, ""Robotics""\nBay Area",https://job-boards.greenhouse.io/acme/jobs/1,greenhouse,resume-robotics,filled,2026-12-20 09:05,,2,Salary expectations | Why Acme?,,,',
    );
  });

  it('keeps a spreadsheet from running a formula a job page put in its title', () => {
    for (const evil of ['=HYPERLINK("https://evil.example","x")', '+1+1', '-1+1', '@SUM(A1)', '\tx', '\rx']) {
      const row = lines(applicationsCsv([record({ title: evil })]))[1] ?? '';
      const title = row.startsWith('Acme,"') ? row.slice('Acme,"'.length) : row.slice('Acme,'.length);
      expect(title.startsWith("'")).toBe(true);
    }
    // 中间的符号没事
    expect(lines(applicationsCsv([record({ title: 'C++ / Go Engineer - Infra' })]))[1]).toContain(',C++ / Go Engineer - Infra,');
  });

  it('the unfilled questions are escaped like any other cell (a label comes from the job page)', () => {
    const row = lines(applicationsCsv([record({ unfilledLabels: ['=cmd()', 'Pay, "base"'] })]))[1] ?? '';
    expect(row.endsWith(',2,"\'=cmd() | Pay, ""base""",,,')).toBe(true);
  });

  it('says where it came from; one I added myself has no filled time, and no link if I gave none', () => {
    const own = record({ id: 'no-link:acme/robot engineer', url: '', addedBy: 'me', resumeId: '', ats: 'other', unfilledLabels: [], status: 'submitted', submittedAt: at(2026, 12, 20, 12, 0), source: 'friend', notes: 'Through Sam, by email' });
    const rows = lines(applicationsCsv([own, record({ queueId: 'x', createdAt: at(2026, 12, 21, 9, 0) })]));
    expect(rows[1]).toBe('Acme,Robotics Software Engineer,,other,,submitted,,2026-12-20 12:00,0,,friend,"Through Sam, by email",');
    expect(rows[2]).toMatch(/,duet,,$/); // 加上来源以前的记录：在队列里的是 Duet 给的
  });

  it('writes just the header when there is nothing', () => {
    expect(lines(applicationsCsv([]))).toEqual([CSV_COLUMNS.join(','), '']);
  });
});

describe('localDateTime', () => {
  it('pads to YYYY-MM-DD HH:MM', () => {
    expect(localDateTime(at(2027, 1, 2, 3, 4))).toBe('2027-01-02 03:04');
    expect(localDateTime(at(2026, 12, 31, 23, 59))).toBe('2026-12-31 23:59');
  });
});

describe('exportSummary', () => {
  it('says how many went out', () => {
    expect(exportSummary(3, 1, 'applications.csv')).toBe('Exported 3 applications (1 submitted) to applications.csv.');
    expect(exportSummary(1, 0, 'applications.csv')).toBe('Exported 1 application (0 submitted) to applications.csv.');
    expect(exportSummary(0, 0, 'applications.csv')).toBe('No applications yet: a job is recorded when you fill it or submit it.');
  });
});

describe('listApplications', () => {
  beforeEach(async () => {
    await resetDbConnectionForTests();
    globalThis.indexedDB = new IDBFactory();
  });

  it('reads every application record', async () => {
    expect(await listApplications()).toEqual([]);
    const input = { company: 'Acme', title: 'Job', ats: 'greenhouse', resumeId: 'r', filledFields: 1, unfilledLabels: [], llmAnswers: [] };
    await upsertApplication({ ...input, url: 'https://job-boards.greenhouse.io/acme/jobs/1', status: 'filled' }, 1000);
    await upsertApplication({ ...input, url: 'https://jobs.lever.co/acme/1/apply', status: 'filled' }, 2000);
    await markSubmitted('https://jobs.lever.co/acme/1', 3000);
    const all = await listApplications();
    expect(all.map((r) => [r.id, r.status]).sort()).toEqual([
      ['https://job-boards.greenhouse.io/acme/jobs/1', 'filled'],
      ['https://jobs.lever.co/acme/1', 'submitted'],
    ]);
  });
});
