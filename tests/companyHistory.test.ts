// 同一家公司投太多的提醒：background 按归一化的公司名查投递记录（30 天，交了的按交的时间算），
// 只回答经得起 speaksForJob 的页面；浮层的提醒文字（lib/overlay/text.ts）。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleMessage } from '@/lib/background/handleMessage';
import { companyNotes } from '@/lib/overlay/text';
import { companyHistory } from '@/lib/queue/companyHistory';
import { markSubmitted, resetDbConnectionForTests, upsertApplication, type ApplicationInput } from '@/utils/db';
import { MessageSchema, type CompanyHistory } from '@/utils/messages';

const DAY = 24 * 60 * 60 * 1000;
// 本地时间中午：日期按本地时区写，不会因为时区跨到前一天
const NOW = new Date(2026, 11, 20, 12).getTime();
const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';
const job = (n: number) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;

const application = (overrides: Partial<ApplicationInput> = {}): ApplicationInput => ({
  url: JOB,
  company: 'Acme',
  title: 'Job 1',
  ats: 'greenhouse',
  resumeId: 'resume-default',
  filledFields: 10,
  unfilledLabels: [],
  llmAnswers: [],
  status: 'filled',
  ...overrides,
});

/** 第 n 个岗位，days 天前第一次 Fill */
const filled = (n: number, days: number, overrides: Partial<ApplicationInput> = {}) =>
  upsertApplication(application({ url: job(n), title: `Job ${n}`, ...overrides }), NOW - days * DAY);

const from = (url: string): Browser.runtime.MessageSender => ({ id: fakeBrowser.runtime.id, url });

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
});

describe('companyHistory', () => {
  it('lists the other jobs at that company from the last 30 days, newest first', async () => {
    await filled(2, 3);
    await filled(3, 10);
    await filled(4, 1);
    await filled(5, 31); // 太早了
    await filled(1, 2); // 就是这个岗位：不算
    await upsertApplication(application({ url: 'https://jobs.lever.co/other/1', company: 'Other Co', title: 'Elsewhere' }), NOW);
    const history = await companyHistory(JOB, 'Acme', NOW);
    expect(history).toEqual({
      others: [
        { title: 'Job 4', status: 'filled', at: NOW - 1 * DAY },
        { title: 'Job 2', status: 'filled', at: NOW - 3 * DAY },
        { title: 'Job 3', status: 'filled', at: NOW - 10 * DAY },
      ],
    });
  });

  it('matches the company however the page writes it', async () => {
    await filled(2, 1, { company: 'ACME' });
    await filled(3, 1, { company: 'Acme, Inc.' });
    const history = await companyHistory(JOB, 'acme inc', NOW);
    expect(history.others.map((o) => o.title).sort()).toEqual(['Job 2', 'Job 3']);
  });

  it('counts a submitted job from when it was submitted', async () => {
    await filled(2, 35);
    await markSubmitted(job(2), { onlyFilled: true }, NOW - 20 * DAY); // 35 天前填、20 天前才交：算
    await filled(3, 40);
    await markSubmitted(job(3), { onlyFilled: true }, NOW - 31 * DAY); // 交了也是 31 天前：不算
    expect((await companyHistory(JOB, 'Acme', NOW)).others).toEqual([{ title: 'Job 2', status: 'submitted', at: NOW - 20 * DAY }]);
  });

  it('says when this job was already submitted, however long ago', async () => {
    await filled(1, 90);
    await markSubmitted(JOB, { onlyFilled: true }, NOW - 60 * DAY);
    expect(await companyHistory(`${JOB}?gh_src=abc`, 'Acme', NOW)).toEqual({ submittedAt: NOW - 60 * DAY, others: [] });
  });

  it('does not say submitted for a job only filled', async () => {
    await filled(1, 1);
    expect(await companyHistory(JOB, 'Acme', NOW)).toStrictEqual({ others: [] });
  });

  it('without a company name, matches nothing', async () => {
    await filled(2, 1, { company: '' });
    await filled(3, 1, { company: 'Inc.' });
    expect(await companyHistory(JOB, '', NOW)).toEqual({ others: [] });
    expect(await companyHistory(JOB, ' Inc ', NOW)).toEqual({ others: [] });
  });

  it('lists at most 20', async () => {
    for (let n = 2; n <= 25; n++) await filled(n, n / 10);
    const history = await companyHistory(JOB, 'Acme', NOW);
    expect(history.others).toHaveLength(20);
    expect(history.others[0]?.title).toBe('Job 2');
  });
});

describe('handleMessage: companyHistory', () => {
  // background 用的是现在的时间：只假装 Date，fake-indexeddb 要真的定时器
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers the page the job is on', async () => {
    await filled(2, 1);
    expect(await handleMessage({ type: 'companyHistory', url: JOB, company: 'Acme' }, from(JOB))).toEqual({
      ok: true,
      history: { others: [{ title: 'Job 2', status: 'filled', at: NOW - DAY }] },
    });
  });

  it('does not tell another site what I applied to', async () => {
    await filled(2, 1);
    expect(await handleMessage({ type: 'companyHistory', url: JOB, company: 'Acme' }, from('https://evil.example/'))).toEqual({
      ok: false,
      error: 'the job does not belong to the page that asked',
    });
  });

  it('rejects a malformed request', () => {
    expect(MessageSchema.safeParse({ type: 'companyHistory', url: JOB, company: 'x'.repeat(301) }).success).toBe(false);
    expect(MessageSchema.safeParse({ type: 'companyHistory', url: 'not a url', company: 'Acme' }).success).toBe(false);
    expect(MessageSchema.safeParse({ type: 'companyHistory', url: JOB }).success).toBe(false);
  });
});

describe('companyNotes', () => {
  const other = (n: number, status: 'filled' | 'submitted', days: number) => ({ title: `Job ${n}`, status, at: NOW - days * DAY });

  it('says nothing without history, or with fewer than 3 others', () => {
    expect(companyNotes('Acme', undefined)).toBeUndefined();
    expect(companyNotes('Acme', { others: [] })).toBeUndefined();
    expect(companyNotes('Acme', { others: [other(2, 'filled', 1), other(3, 'submitted', 2)] })).toBeUndefined();
  });

  it('says this job was submitted, and when', () => {
    expect(companyNotes('Acme', { submittedAt: NOW - 8 * DAY, others: [] })).toEqual({
      submitted: 'You already submitted this job on Dec 12.',
    });
  });

  it('from 3 others on, lists them, and which were only filled', () => {
    const history: CompanyHistory = { others: [other(2, 'submitted', 1), other(3, 'filled', 5), other(4, 'submitted', 19)] };
    expect(companyNotes('Acme', history)).toEqual({
      recent: {
        heading: 'You filled or submitted 3 other jobs at Acme in the last 30 days:',
        items: ['Job 2 · submitted Dec 19', 'Job 3 · filled Dec 15, not submitted', 'Job 4 · submitted Dec 1'],
        hint: 'Some companies limit how many applications they accept: apply to the ones that fit best.',
      },
    });
  });

  it('can say both', () => {
    const history: CompanyHistory = {
      submittedAt: NOW,
      others: [other(2, 'filled', 1), other(3, 'filled', 2), other(4, 'filled', 3)],
    };
    const notes = companyNotes('Acme', history);
    expect(notes?.submitted).toBe('You already submitted this job on Dec 20.');
    expect(notes?.recent?.items).toHaveLength(3);
  });
});
