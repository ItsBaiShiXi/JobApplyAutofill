// 岗位队列：导入进 IndexedDB、Open next 的顺序、打开岗位、Fill 记下投递时队列跟着变、
// 浮层问队列里指定的简历（只回答岗位所在页面自己的）、变更通知。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleMessage } from '@/lib/background/handleMessage';
import { onQueueChange } from '@/lib/queue/changes';
import { openNext, openQueueItem } from '@/lib/queue/open';
import {
  deleteQueueItem,
  getApplication,
  getQueueItem,
  importQueue,
  listQueue,
  nextQueued,
  putQueueItem,
  resetDbConnectionForTests,
  setQueueStatus,
  upsertApplication,
  type ApplicationInput,
  type QueueItem,
} from '@/utils/db';
import type { FillRecord } from '@/utils/messages';

const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';

const item = (n: number, overrides: Partial<QueueItem> = {}): QueueItem => ({
  id: `https://job-boards.greenhouse.io/acme/jobs/${n}`,
  url: `https://job-boards.greenhouse.io/acme/jobs/${n}`,
  company: 'Acme',
  title: `Job ${n}`,
  ats: 'greenhouse',
  priority: 2,
  source: 'duet',
  status: 'queued',
  addedAt: 1000 + n,
  ...overrides,
});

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

const fillRecord = (overrides: Partial<FillRecord> = {}): FillRecord => ({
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

const from = (url: string): Browser.runtime.MessageSender => ({ id: fakeBrowser.runtime.id, url });

/** 下一次队列变更通知 */
const nextChange = () =>
  new Promise<void>((resolve) => {
    const stop = onQueueChange(() => {
      stop();
      resolve();
    });
  });

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('importQueue', () => {
  it('adds new jobs, leaves ones already in the queue alone, and counts repeats inside the file', async () => {
    await putQueueItem(item(1, { status: 'opened', notes: 'mine' }));
    const result = await importQueue([item(1), item(2), item(2, { title: 'again' }), item(3)]);
    expect(result).toEqual({ added: 2, alreadyApplied: 0, duplicates: 2 });
    expect(await getQueueItem(item(1).url)).toMatchObject({ status: 'opened', notes: 'mine' });
    expect(await getQueueItem(item(2).url)).toMatchObject({ title: 'Job 2', status: 'queued' });
  });

  it('marks jobs I already applied to by their record, and links the record to the queue', async () => {
    await upsertApplication(application({ status: 'submitted' }));
    const result = await importQueue([item(1), item(2)]);
    expect(result).toEqual({ added: 1, alreadyApplied: 1, duplicates: 0 });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'submitted' });
    expect(await getApplication(JOB)).toMatchObject({ queueId: JOB, status: 'submitted' });
    expect(await nextQueued()).toMatchObject({ title: 'Job 2' }); // Open next 不会再打开投过的
  });
});

describe('queue order and status', () => {
  it('Open next takes the highest priority first, then the one imported first', async () => {
    await importQueue([item(1, { priority: 3 }), item(2, { priority: 1, addedAt: 5000 }), item(3, { priority: 1, addedAt: 4000 })]);
    await putQueueItem(item(4, { priority: 1, addedAt: 1, status: 'opened' }));
    expect((await nextQueued())?.title).toBe('Job 3');
    await setQueueStatus(item(3).id, 'skipped');
    expect((await nextQueued())?.title).toBe('Job 2');
  });

  it('changes or removes one job; a job that is gone stays gone', async () => {
    await importQueue([item(1)]);
    expect(await setQueueStatus(item(1).id, 'skipped')).toMatchObject({ status: 'skipped' });
    await deleteQueueItem(item(1).id);
    expect(await listQueue()).toEqual([]);
    expect(await setQueueStatus(item(1).id, 'queued')).toBeUndefined();
    expect(await listQueue()).toEqual([]);
  });
});

describe('Fill records a queued job', () => {
  it('marks it filled and links the record; a submitted job is not taken back', async () => {
    await importQueue([item(1, { status: 'opened' }), item(2, { status: 'submitted' }), item(3, { status: 'skipped' })]);
    expect(await upsertApplication(application())).toMatchObject({ queueId: JOB });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'filled' });

    await upsertApplication(application({ url: item(2).url }));
    expect(await getQueueItem(item(2).url)).toMatchObject({ status: 'submitted' });
    // 跳过了又去填了：算 filled
    await upsertApplication(application({ url: item(3).url }));
    expect(await getQueueItem(item(3).url)).toMatchObject({ status: 'filled' });
  });

  it('a job that is not in the queue gets no queueId', async () => {
    expect((await upsertApplication(application())).queueId).toBeUndefined();
  });

  it('the side panel hears about it', async () => {
    await importQueue([item(1)]);
    const changed = nextChange();
    expect(await handleMessage({ type: 'recordFill', record: fillRecord() }, from(JOB))).toEqual({ ok: true });
    await changed;
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'filled' });
  });
});

describe('opening jobs', () => {
  it('opens a job in a new tab and marks it opened; a filled one stays filled', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await importQueue([item(1), item(2, { status: 'filled' })]);
    expect(await openQueueItem(item(1))).toMatchObject({ status: 'opened' });
    expect(create).toHaveBeenLastCalledWith({ url: item(1).url, active: true });
    expect(await openQueueItem(item(2, { status: 'filled' }))).toMatchObject({ status: 'filled' });
    expect(await getQueueItem(item(2).url)).toMatchObject({ status: 'filled' });
  });

  it('never opens anything but an http(s) link', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await expect(openQueueItem(item(1, { url: 'javascript:alert(1)' }))).rejects.toThrow(/not an http\(s\) link/);
    expect(create).not.toHaveBeenCalled();
  });

  it('Open next opens the first queued job, and nothing when the queue is done', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await importQueue([item(1, { priority: 2 }), item(2, { priority: 1 })]);
    const changed = nextChange();
    expect(await openNext()).toMatchObject({ title: 'Job 2', status: 'opened' });
    await changed;
    expect(await openNext()).toMatchObject({ title: 'Job 1' });
    create.mockClear();
    expect(await openNext()).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('handleMessage: queuedResume', () => {
  it('tells the job page which resume the queue chose', async () => {
    await importQueue([item(1, { resumeId: 'resume-robotics' }), item(2)]);
    expect(await handleMessage({ type: 'queuedResume', url: JOB }, from(JOB))).toEqual({ ok: true, resumeId: 'resume-robotics' });
    // 申请页的链接（带跟踪参数）也对得上
    const tracked = `${JOB}?gh_src=abc&utm_source=duet`;
    expect(await handleMessage({ type: 'queuedResume', url: tracked }, from(tracked))).toEqual({ ok: true, resumeId: 'resume-robotics' });
    expect(await handleMessage({ type: 'queuedResume', url: item(2).url }, from(item(2).url))).toEqual({ ok: true });
  });

  it('answers only the page of that job', async () => {
    await importQueue([item(1, { resumeId: 'resume-robotics' })]);
    const reply = await handleMessage({ type: 'queuedResume', url: JOB }, from('https://evil.example/'));
    expect(reply).toEqual({ ok: false, error: 'the job does not belong to the page that asked' });
  });
});
