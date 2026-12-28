// 投递页（entrypoints/applications）的逻辑：进展、时间范围、分天 / 周 / 月、按来源的回复率、筛选和排序、改 / 删 / 撤回。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { currentStage, hasReply, reached, withStage } from '@/lib/applications/progress';
import { binApplications, countTicks, inPeriod, percent, totals, totalsBySource } from '@/lib/applications/stats';
import { matchesFilter, matchesSearch, sortApplications } from '@/lib/applications/view';
import { applicationsCsv } from '@/lib/queue/exportCsv';
import {
  addSubmitted,
  deleteApplication,
  editApplication,
  getApplication,
  getQueueItem,
  importQueue,
  listApplications,
  listApplicationsByCompany,
  resetDbConnectionForTests,
  restoreApplication,
  undoSubmitted,
  upsertApplication,
  type ApplicationRecord,
} from '@/utils/db';

const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const NOW = at(2026, 12, 27, 15);

let n = 0;
const record = (over: Partial<ApplicationRecord> = {}): ApplicationRecord => ({
  id: `https://example.com/${++n}`,
  url: `https://example.com/${n}`,
  company: 'Acme',
  companyKey: 'acme',
  title: 'Engineer',
  ats: 'other',
  resumeId: '',
  createdAt: NOW,
  updatedAt: NOW,
  filledFields: 0,
  unfilledLabels: [],
  llmAnswers: [],
  status: 'submitted',
  submittedAt: NOW,
  ...over,
});

describe('progress', () => {
  it('keeps every step, so an interview still counts after a rejection', () => {
    const interview = withStage(undefined, 'interview', 1);
    const progress = withStage(interview, 'rejected', 2);
    expect(progress).toEqual([
      { stage: 'interview', at: 1 },
      { stage: 'rejected', at: 2 },
    ]);
    expect(currentStage({ progress })).toBe('rejected');
    expect(reached({ progress }, 'interview')).toBe(true);
    expect(reached({ progress }, 'offer')).toBe(false);
  });

  it('going back to an earlier step drops the ones after it; waiting drops all', () => {
    const progress = withStage(withStage(undefined, 'interview', 1), 'rejected', 2);
    expect(withStage(progress, 'interview', 3)).toEqual([{ stage: 'interview', at: 1 }]);
    expect(withStage(progress, undefined, 3)).toBeUndefined();
  });

  it('an offer means there was an interview; nothing recorded is no reply', () => {
    expect(reached({ progress: [{ stage: 'offer', at: 1 }] }, 'interview')).toBe(true);
    expect(reached({ progress: [{ stage: 'assessment', at: 1 }] }, 'interview')).toBe(false);
    expect(hasReply({})).toBe(false);
    expect(hasReply({ progress: [] })).toBe(false);
  });
});

describe('period and bins', () => {
  it('the last 7 days include today and start at midnight', () => {
    expect(inPeriod(at(2026, 12, 21, 0), '7', NOW)).toBe(true);
    expect(inPeriod(at(2026, 12, 20, 23, 59), '7', NOW)).toBe(false);
    expect(inPeriod(0, 'all', NOW)).toBe(true);
  });

  it('one bar per day, today last', () => {
    const { unit, bins } = binApplications([NOW, at(2026, 12, 27, 0), at(2026, 12, 26, 23, 59)], '7', NOW);
    expect(unit).toBe('day');
    expect(bins.map((b) => b.count)).toEqual([0, 0, 0, 0, 0, 1, 2]);
    expect(bins[0]?.start).toBe(at(2026, 12, 21, 0));
  });

  it('all time shows at least two weeks, then weeks, then months', () => {
    const units = [at(2026, 12, 26), at(2026, 11, 1), at(2025, 11, 30)].map((first) => binApplications([first, NOW], 'all', NOW));
    expect(units.map((u) => [u.unit, u.bins.length])).toEqual([
      ['day', 14],
      ['week', 9],
      ['month', 14],
    ]);
    for (const { bins } of units) expect(bins.reduce((sum, b) => sum + b.count, 0)).toBe(2); // 一个都不漏
  });

  it('12 weeks are 12 whole bars, matching what the period lets through', () => {
    const { unit, bins } = binApplications([], '84', NOW);
    expect([unit, bins.length]).toEqual(['week', 12]);
    expect(inPeriod(bins[0]?.start ?? 0, '84', NOW)).toBe(true);
    expect(inPeriod((bins[0]?.start ?? 0) - 1, '84', NOW)).toBe(false);
  });

  it('days keep their own midnight across a clock change', () => {
    const { bins } = binApplications([], '30', at(2026, 11, 10));
    expect(bins.every((b) => new Date(b.start).getHours() === 0)).toBe(true);
    expect(bins).toHaveLength(30);
  });

  it('ticks are whole numbers that cover the tallest bar', () => {
    expect(countTicks(0)).toEqual([0, 1]);
    expect(countTicks(3)).toEqual([0, 1, 2, 3]);
    expect(countTicks(9)).toEqual([0, 5, 10]);
    for (const max of [1, 4, 5, 37, 99, 1234, 9999]) {
      const ticks = countTicks(max);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
    }
  });
});

describe('totals', () => {
  const progress = (...stages: ('assessment' | 'interview' | 'offer' | 'rejected')[]) => stages.map((stage) => ({ stage, at: 1 }));

  it('counts replies, interviews, offers and rejections', () => {
    const records = [record(), record({ progress: progress('interview', 'rejected') }), record({ progress: progress('offer') })];
    expect(totals(records)).toEqual({ applied: 3, replies: 2, interviews: 2, offers: 1, rejected: 1 });
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 0)).toBeUndefined();
  });

  it('groups by source: most applications first, not set last, queue jobs are Duet', () => {
    const records = [
      record(),
      record(),
      record(),
      record({ source: 'friend', progress: progress('interview') }),
      record({ queueId: 'x' }),
      record({ source: 'duet' }),
    ];
    expect(totalsBySource(records).map((r) => [r.source, r.applied, r.replies])).toEqual([
      ['duet', 2, 0],
      ['friend', 1, 1],
      [undefined, 3, 0],
    ]);
  });
});

describe('list', () => {
  it('filters by where the application is', () => {
    const waiting = record();
    const rejected = record({ progress: [{ stage: 'interview', at: 1 }, { stage: 'rejected', at: 2 }] });
    const filled = record({ status: 'filled' });
    const ids = (filter: Parameters<typeof matchesFilter>[1]) =>
      [waiting, rejected, filled].filter((r) => matchesFilter(r, filter)).map((r) => r.id);
    expect(ids('submitted')).toEqual([waiting.id, rejected.id]);
    expect(ids('waiting')).toEqual([waiting.id]);
    expect(ids('interview')).toEqual([]); // 现在到哪一步，不是走过哪一步
    expect(ids('rejected')).toEqual([rejected.id]);
    expect(ids('filled')).toEqual([filled.id]);
  });

  it('searches the source name and the notes too', () => {
    const r = record({ source: 'friend', notes: 'Kim passed it on' });
    expect(matchesSearch(r, 'kim FRIEND')).toBe(true);
    expect(matchesSearch(r, 'linkedin')).toBe(false);
  });

  it('sorts both ways; equal ones newest first', () => {
    const a = record({ company: 'Zoox', submittedAt: 1 });
    const b = record({ company: 'acme', submittedAt: 2 });
    const c = record({ company: 'Acme', submittedAt: 3 });
    expect(sortApplications([a, b, c], { key: 'company', descending: false })).toEqual([c, b, a]);
    expect(sortApplications([a, b, c], { key: 'applied', descending: true })).toEqual([c, b, a]);
    expect(sortApplications([a, b, c], { key: 'source', descending: true })).toEqual([c, b, a]);
  });
});

describe('editing', () => {
  const URL = 'https://job-boards.greenhouse.io/acme/jobs/1';
  const fill = {
    url: URL,
    company: 'Acme',
    title: 'Engineer',
    ats: 'greenhouse',
    resumeId: 'r',
    filledFields: 1,
    unfilledLabels: [],
    llmAnswers: [],
    status: 'filled' as const,
  };
  const progress = [{ stage: 'interview' as const, at: 5 }];

  beforeEach(async () => {
    await resetDbConnectionForTests();
    globalThis.indexedDB = new IDBFactory();
  });

  it('changes one record, keeps its id, and can be undone', async () => {
    const { record: saved } = await addSubmitted({ company: 'Globex', title: 'Data Engineer', submittedAt: 1000, addedBy: 'me' });
    const before = await editApplication(saved.id, { company: 'Initech Inc.', progress, submittedAt: 2000 });
    expect(await listApplications()).toEqual([
      expect.objectContaining({ id: saved.id, company: 'Initech Inc.', progress, submittedAt: 2000, createdAt: 2000, updatedAt: saved.updatedAt }),
    ]);
    expect(await listApplicationsByCompany('Initech', 0)).toHaveLength(1); // 同公司提醒按新的公司名算
    expect(before).toEqual(saved);
    await restoreApplication(saved);
    expect(await listApplications()).toEqual([saved]);
    expect(await editApplication('gone', { notes: 'x' })).toBeUndefined();
    expect(await listApplications()).toHaveLength(1);
  });

  it('the time of the first Fill stays when I change the date of a filled one', async () => {
    const saved = await upsertApplication({ ...fill, status: 'submitted' }, 1000);
    await editApplication(saved.id, { submittedAt: 5000 });
    expect(await getApplication(URL)).toMatchObject({ createdAt: 1000, submittedAt: 5000 });
  });

  it('filling the same job again keeps the progress', async () => {
    const saved = await upsertApplication(fill, 1000);
    await editApplication(saved.id, { progress });
    expect((await upsertApplication(fill, 2000)).progress).toEqual(progress);
  });

  it('undoing "Not submitted" brings back the record and the queue job', async () => {
    const id = URL;
    await importQueue([{ id, url: URL, company: 'Acme', title: 'Engineer', priority: 1, source: 'duet', status: 'queued', addedAt: 1 }]);
    const { record: saved } = await addSubmitted({ url: URL, company: 'Acme', title: 'Engineer', addedBy: 'me' });
    expect(await undoSubmitted(id)).toEqual({ removed: true, queue: 'queued' });
    await restoreApplication(saved);
    expect(await getApplication(URL)).toEqual(saved);
    expect((await getQueueItem(URL))?.status).toBe('submitted');
  });

  it('removing a filled one leaves the queue alone', async () => {
    const saved = await upsertApplication(fill, 1000);
    expect(await deleteApplication(saved.id)).toEqual(saved);
    expect(await listApplications()).toEqual([]);
  });

  it('applications.csv lists the steps', () => {
    const csv = applicationsCsv([record({ progress: [{ stage: 'interview', at: at(2026, 12, 20) }, { stage: 'rejected', at: at(2026, 12, 24) }] })]);
    expect(csv).toContain(',Interview 2026-12-20 | Rejected 2026-12-24\r\n');
  });
});
