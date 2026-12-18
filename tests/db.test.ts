import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearApiKey,
  getApiKey,
  getApplication,
  getDb,
  listApplicationsByCompany,
  listQueue,
  putQueueItem,
  resetDbConnectionForTests,
  setApiKey,
  upsertApplication,
  type ApplicationInput,
  type QueueItem,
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

  it('keeps the queueId from an earlier fill', async () => {
    await upsertApplication(application({ queueId: 'q1' }), 1000);
    expect((await upsertApplication(application(), 2000)).queueId).toBe('q1');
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

describe('queue', () => {
  const item = (id: string, status: QueueItem['status']): QueueItem => ({
    id,
    url: id,
    company: 'Acme',
    title: 'SWE',
    priority: 1,
    source: 'duet',
    status,
    addedAt: 1,
  });

  it('filters by status', async () => {
    await putQueueItem(item('https://jobs.lever.co/acme/1', 'queued'));
    await putQueueItem(item('https://jobs.lever.co/acme/2', 'submitted'));
    expect((await listQueue('queued')).map((q) => q.id)).toEqual(['https://jobs.lever.co/acme/1']);
    expect(await listQueue()).toHaveLength(2);
  });
});

it('refuses to open from a web page (content script would get the page’s IndexedDB)', () => {
  vi.stubGlobal('location', { protocol: 'https:' });
  expect(() => getDb()).toThrow(/content script/);
});
