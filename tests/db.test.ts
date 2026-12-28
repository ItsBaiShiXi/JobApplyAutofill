import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sourceOf } from '@/lib/applications/source';
import {
  clearApiKey,
  getApiKey,
  getApplication,
  getDb,
  listApplicationsByCompany,
  resetDbConnectionForTests,
  restoreApplication,
  setApiKey,
  upsertApplication,
  type ApplicationInput,
} from '@/utils/db';

beforeEach(async () => {
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory(); // 每个测试一个全新的空数据库
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const DAY = 24 * 60 * 60 * 1000;

const application = (overrides: Partial<ApplicationInput> = {}): ApplicationInput => ({
  url: 'https://jobs.lever.co/acme/abc-123/apply',
  company: 'Acme, Inc.',
  title: 'Software Engineer',
  ats: 'lever',
  resumeId: 'resume-default',
  filledFields: 10,
  unfilledLabels: [],
  llmAnswers: [],
  status: 'filled',
  ...overrides,
});

describe('API key', () => {
  it('is undefined until set, trimmed when set, and removable', async () => {
    expect(await getApiKey()).toBeUndefined();
    await setApiKey('  sk-ant-test  ');
    expect(await getApiKey()).toBe('sk-ant-test');
    await clearApiKey();
    expect(await getApiKey()).toBeUndefined();
  });

  it('rejects an empty key', async () => {
    await expect(setApiKey('   ')).rejects.toThrow(/empty/);
  });
});

describe('applications', () => {
  it('upserts by URL: re-filling the same job updates one record', async () => {
    const first = await upsertApplication(application(), 1000);
    const second = await upsertApplication(
      application({ url: 'https://jobs.lever.co/acme/abc-123?lever-source=LinkedIn', filledFields: 12 }),
      2000,
    );

    expect(second.id).toBe(first.id);
    expect(second.createdAt).toBe(1000);
    expect(second.updatedAt).toBe(2000);
    expect(second.filledFields).toBe(12);
    expect(second.companyKey).toBe('acme');
    expect(await getApplication('https://jobs.lever.co/acme/abc-123')).toEqual(second);
  });

  it('never downgrades a submitted record back to filled', async () => {
    await upsertApplication(application({ status: 'submitted' }), 1000);
    const after = await upsertApplication(application({ status: 'filled' }), 2000);
    expect(after.status).toBe('submitted');
    expect(after.submittedAt).toBe(1000);
  });

  it('keeps each step of a multi-step form apart: filling a step again replaces only that step', async () => {
    const answer = { question: 'Why Acme?', answer: 'Robots.', type: 'why_company' as const, confidence: 0.6, edited: false };
    const workday = (step: string, filledFields: number, unfilledLabels: string[], llmAnswers: ApplicationInput['llmAnswers'] = []) =>
      application({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/SWE_R1/apply', ats: 'workday', step, filledFields, unfilledLabels, llmAnswers });

    await upsertApplication(workday('My Information', 8, ['State']), 1000);
    await upsertApplication(workday('My Experience', 5, ['Education 1: Field of Study', 'Skills']), 2000);
    await upsertApplication(workday('Application Questions 1 of 2', 3, [], [answer]), 3000);
    // 回到 My Information 再 Fill 一次：State 这次填上了
    const after = await upsertApplication(workday('My Information', 9, []), 4000);

    expect(after.steps?.map((s) => [s.step, s.filledFields])).toEqual([
      ['My Information', 9],
      ['My Experience', 5],
      ['Application Questions 1 of 2', 3],
    ]);
    expect(after.filledFields).toBe(17);
    expect(after.unfilledLabels).toEqual(['My Experience: Education 1: Field of Study', 'My Experience: Skills']);
    expect(after.llmAnswers).toEqual([answer]);
    expect(after.createdAt).toBe(1000);
    expect(after).not.toHaveProperty('step');
  });

  it('a one-page form (no step) replaces the whole record, as before', async () => {
    await upsertApplication(application({ unfilledLabels: ['Salary'] }), 1000);
    const after = await upsertApplication(application({ filledFields: 11, unfilledLabels: [] }), 2000);
    expect(after.unfilledLabels).toEqual([]);
    expect(after.filledFields).toBe(11);
    expect(after.steps).toBeUndefined();
  });

  it('an old record from the queue still counts as Duet after another fill', async () => {
    await restoreApplication({ ...(await upsertApplication(application(), 1000)), queueId: 'q1' });
    const after = await upsertApplication(application({ source: 'linkedin' }), 2000);
    expect(after.queueId).toBe('q1');
    expect(sourceOf(after)).toBe('duet');
  });

  it('lists recent applications to the same company, however the name is written', async () => {
    const now = 100 * DAY;
    await upsertApplication(application({ url: 'https://jobs.lever.co/acme/1', company: 'Acme, Inc.' }), now - 1 * DAY);
    await upsertApplication(application({ url: 'https://jobs.lever.co/acme/2', company: 'ACME' }), now - 10 * DAY);
    await upsertApplication(application({ url: 'https://jobs.lever.co/acme/3', company: 'Acme' }), now - 40 * DAY);
    await upsertApplication(application({ url: 'https://jobs.lever.co/other/1', company: 'Other' }), now - 1 * DAY);

    const recent = await listApplicationsByCompany('acme llc', now - 30 * DAY);
    expect(recent.map((r) => r.url).sort()).toEqual(['https://jobs.lever.co/acme/1', 'https://jobs.lever.co/acme/2']);
  });
});

it('a database from before the queue was removed still opens, and the jobs saved in it are left alone', async () => {
  const old = await openDB('apply-autofill', 3, {
    upgrade(db) {
      for (const name of ['secrets', 'pageHtml']) db.createObjectStore(name);
      for (const name of ['queue', 'applications', 'pages']) db.createObjectStore(name, { keyPath: 'id' });
      db.createObjectStore('learned', { keyPath: 'key' });
    },
  });
  await old.put('queue', { id: 'q', title: 'SWE' });
  old.close();
  await upsertApplication(application(), 1000);
  expect(await ((await getDb()) as unknown as IDBPDatabase).getAll('queue')).toEqual([{ id: 'q', title: 'SWE' }]);
});

it('refuses to open from a web page (content script would get the page’s IndexedDB)', () => {
  vi.stubGlobal('location', { protocol: 'https:' });
  expect(() => getDb()).toThrow(/content script/);
});
