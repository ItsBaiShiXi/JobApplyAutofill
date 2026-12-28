// 提交之后：认出 ATS 的确认页（只看网址）、background 只把经 Fill 填过的岗位标成 submitted、
// side panel 手动标和撤回、content script 只在确认页上报告。
// 确认页网址用的是搜索引擎收录的真实确认页（公开页面，2026-12-20 查的）。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { confirmedJobUrl } from '@/lib/adapters/confirmation';
import { handleMessage } from '@/lib/background/handleMessage';
import { reportConfirmation } from '@/lib/fill/submitted';
import { onQueueChange } from '@/lib/queue/changes';
import {
  addSubmitted,
  getApplication,
  getQueueItem,
  importQueue,
  markSubmitted,
  resetDbConnectionForTests,
  undoSubmitted,
  upsertApplication,
  type ApplicationInput,
  type QueueItem,
} from '@/utils/db';
import { jobKey } from '@/utils/ids';
import type { Reply } from '@/utils/messages';

const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';
const CONFIRMATION = `${JOB}/confirmation`;

const confirmed = (url: string) => confirmedJobUrl(new URL(url));

describe('confirmedJobUrl', () => {
  it.each([
    // Greenhouse 直链
    ['https://job-boards.greenhouse.io/censys/jobs/8003570002/confirmation', 'https://job-boards.greenhouse.io/censys/jobs/8003570002'],
    ['https://job-boards.greenhouse.io/censys/jobs/8003570002/confirmation/', 'https://job-boards.greenhouse.io/censys/jobs/8003570002'],
    ['https://boards.greenhouse.io/brooklinen/jobs/7114339/confirmation', 'https://job-boards.greenhouse.io/brooklinen/jobs/7114339'],
    // Greenhouse 内嵌（公司官网的 iframe）
    [
      'https://boards.greenhouse.io/embed/job_app/confirmation?for=monzo&gh_src=8114893a1us&token=6602111',
      'https://job-boards.greenhouse.io/monzo/jobs/6602111',
    ],
    ['https://job-boards.greenhouse.io/embed/job_app/confirmation?for=nuro&token=8180955', 'https://job-boards.greenhouse.io/nuro/jobs/8180955'],
    // Lever
    [
      'https://jobs.lever.co/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074/thanks',
      'https://jobs.lever.co/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074',
    ],
    [
      'https://jobs.lever.co/Spinquest/a8ef7a5d-f6e0-45d7-9731-42a78543de6f/thanks?lever-source=x',
      'https://jobs.lever.co/Spinquest/a8ef7a5d-f6e0-45d7-9731-42a78543de6f',
    ],
  ])('%s is the confirmation page of %s', (page, job) => {
    expect(confirmed(page)).toBe(job);
  });

  it.each([
    'https://job-boards.greenhouse.io/censys/jobs/8003570002', // 申请页本身
    'https://job-boards.greenhouse.io/censys/jobs/8003570002/confirmation/extra',
    'https://job-boards.greenhouse.io/censys/jobs/abc/confirmation',
    'https://job-boards.greenhouse.io/censys/confirmation',
    'http://job-boards.greenhouse.io/censys/jobs/8003570002/confirmation', // 不是 https
    'https://evil.example/censys/jobs/8003570002/confirmation', // 不是 ATS
    'https://boards.greenhouse.io/embed/job_app?for=monzo&token=6602111', // 内嵌的申请表
    'https://boards.greenhouse.io/embed/job_app/confirmation?for=monzo', // 没有岗位 id
    'https://boards.greenhouse.io/embed/job_app/confirmation?for=monzo&token=12a',
    'https://boards.greenhouse.io/embed/job_app/confirmation?for=a%2Fb&token=1', // 公司名带斜杠，拼不出路径
    'https://boards.greenhouse.io/embed/job_app/confirmation?token=1',
    'https://jobs.lever.co/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074/apply',
    'https://jobs.lever.co/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074/thanks/more',
    'https://jobs.lever.co/omnidian/not-a-posting-id/thanks',
    'https://jobs.lever.co/acme/jobs/1/confirmation', // 别家的格式不串
    'https://job-boards.greenhouse.io/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074/thanks',
    // Ashby 提交后网址不变，不认
    'https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application',
    'https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/thanks',
  ])('%s is not a confirmation page', (page) => {
    expect(confirmed(page)).toBeUndefined();
  });

  it('gives the same job key as the application page the record was filled on', () => {
    const pairs = [
      ['https://job-boards.greenhouse.io/censys/jobs/8003570002/confirmation', 'https://job-boards.greenhouse.io/censys/jobs/8003570002?gh_src=abc'],
      [
        'https://boards.greenhouse.io/embed/job_app/confirmation?for=monzo&token=6602111',
        'https://boards.greenhouse.io/embed/job_app?for=monzo&token=6602111&validityToken=xyz',
      ],
      [
        'https://jobs.lever.co/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074/thanks',
        'https://jobs.lever.co/omnidian/e4bd2d30-9fb0-443f-a7c6-628851828074/apply?lever-origin=applied',
      ],
    ];
    for (const [page, applied] of pairs) expect(jobKey(confirmed(page!)!)).toBe(jobKey(applied!));
  });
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

const queued = (overrides: Partial<QueueItem> = {}): QueueItem => ({
  id: JOB,
  url: JOB,
  company: 'Acme',
  title: 'Job 1',
  ats: 'greenhouse',
  priority: 2,
  source: 'duet',
  status: 'opened',
  addedAt: 1000,
  ...overrides,
});

const BY_HAND = { company: 'Acme', title: 'Job 1', addedBy: 'me' } as const;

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

describe('markSubmitted', () => {
  it('marks a filled job and its queue job submitted, with the time it happened', async () => {
    await importQueue([queued()]);
    await upsertApplication(application(), 1000);
    expect(await markSubmitted(JOB, 5000)).toEqual({ application: true, queue: true });
    expect(await getApplication(JOB)).toMatchObject({ status: 'submitted', submittedAt: 5000, updatedAt: 5000, createdAt: 1000 });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'submitted' });
  });

  it('leaves a job without a record alone', async () => {
    await importQueue([queued()]);
    expect(await markSubmitted(JOB)).toEqual({ application: false, queue: false });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'opened' });
    expect(await getApplication(JOB)).toBeUndefined();
  });

  it('keeps the first submittedAt when it is marked again', async () => {
    await upsertApplication(application(), 1000);
    await markSubmitted(JOB, 5000);
    expect(await markSubmitted(JOB, 9000)).toEqual({ application: false, queue: false });
    expect(await getApplication(JOB)).toMatchObject({ status: 'submitted', submittedAt: 5000, updatedAt: 5000 });
  });

  it('a Fill after submitting does not take it back', async () => {
    await upsertApplication(application(), 1000);
    await markSubmitted(JOB, 5000);
    await upsertApplication(application(), 9000);
    expect(await getApplication(JOB)).toMatchObject({ status: 'submitted', submittedAt: 5000 });
  });
});

describe('open pages follow (the side panel, the Applications page)', () => {
  it('a job outside the queue: both the Fill and the submit are announced', async () => {
    const { status: _status, ...fill } = application();
    const filled = nextChange();
    expect(await handleMessage({ type: 'recordFill', record: { ...fill, status: 'filled' } }, from(JOB))).toMatchObject({ ok: true });
    await filled;
    const submitted = nextChange();
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toMatchObject({ ok: true, submitted: true });
    await submitted;
    expect(await getQueueItem(JOB)).toBeUndefined();
  });
});

describe('undoSubmitted', () => {
  it('takes an automatic mark back: the record is filled again without submittedAt, the queue job filled', async () => {
    await importQueue([queued()]);
    await upsertApplication(application(), 1000);
    await markSubmitted(JOB, 5000);
    expect(await undoSubmitted(JOB, 7000)).toEqual({ queue: 'filled', removed: false });
    const record = await getApplication(JOB);
    expect(record).toMatchObject({ status: 'filled', updatedAt: 7000, createdAt: 1000 });
    expect(record).not.toHaveProperty('submittedAt');
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'filled' });
    // 再标一次，记的是新的时间
    await markSubmitted(JOB, 9000);
    expect(await getApplication(JOB)).toMatchObject({ status: 'submitted', submittedAt: 9000 });
  });

  it('a job I marked without filling it: the record goes away, the queue job goes back where it was', async () => {
    await importQueue([queued({ status: 'queued' })]);
    await addSubmitted({ ...BY_HAND, url: JOB });
    expect(await undoSubmitted(JOB)).toEqual({ queue: 'queued', removed: true });
    const item = await getQueueItem(JOB);
    expect(item).toMatchObject({ status: 'queued' });
    expect(item).not.toHaveProperty('beforeSubmitted');
    expect(await getApplication(JOB)).toBeUndefined();

    await importQueue([queued({ id: 'https://jobs.lever.co/acme/1', url: 'https://jobs.lever.co/acme/1', status: 'opened' })]);
    await addSubmitted({ ...BY_HAND, url: 'https://jobs.lever.co/acme/1' });
    expect(await undoSubmitted('https://jobs.lever.co/acme/1')).toEqual({ queue: 'opened', removed: true });
  });

  it('without a known earlier status: filled if I filled it here, otherwise queued', async () => {
    await upsertApplication(application({ status: 'submitted' }), 1000);
    await importQueue([queued(), queued({ id: 'https://jobs.lever.co/acme/1', url: 'https://jobs.lever.co/acme/1', status: 'submitted' })]);
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'submitted' }); // 导入时照投递记录标的
    expect(await undoSubmitted(JOB)).toEqual({ queue: 'filled', removed: false });
    expect(await undoSubmitted('https://jobs.lever.co/acme/1')).toEqual({ queue: 'queued', removed: false });
  });

  it('leaves a job that is not submitted alone', async () => {
    await importQueue([queued()]);
    await upsertApplication(application({ queueId: JOB }), 1000);
    expect(await undoSubmitted(JOB, 7000)).toEqual({ removed: false });
    expect(await getApplication(JOB)).toMatchObject({ status: 'filled', updatedAt: 1000 });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'filled' });
  });
});

describe('handleMessage: confirmationPage', () => {
  it('marks the job filled on that site submitted, and the side panel hears about it', async () => {
    await importQueue([queued()]);
    await upsertApplication(application({ queueId: JOB }));
    const changed = nextChange();
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toEqual({
      ok: true,
      submitted: true,
    });
    await changed;
    expect(await getApplication(JOB)).toMatchObject({ status: 'submitted' });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'submitted' });
    // 刷新确认页：没有要改的
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toEqual({
      ok: true,
      submitted: false,
    });
  });

  it('works from the Greenhouse iframe on a company site (a different host than the record)', async () => {
    await upsertApplication(application({ url: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1&validityToken=v' }));
    const page = 'https://boards.greenhouse.io/embed/job_app/confirmation?for=acme&token=1';
    expect(await handleMessage({ type: 'confirmationPage', url: page }, from(page))).toEqual({ ok: true, submitted: true });
    expect(await getApplication(JOB)).toMatchObject({ status: 'submitted' });
  });

  it('does not mark a job I never filled here', async () => {
    await importQueue([queued()]);
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toEqual({
      ok: true,
      submitted: false,
    });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'opened' });
  });

  it('decides itself whether the page is a confirmation page', async () => {
    await upsertApplication(application());
    expect(await handleMessage({ type: 'confirmationPage', url: JOB }, from(JOB))).toEqual({
      ok: false,
      error: 'not a confirmation page',
    });
    expect(await getApplication(JOB)).toMatchObject({ status: 'filled' });
  });

  it('listens only to the confirmation page itself', async () => {
    await upsertApplication(application());
    const reply = await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from('https://evil.example/'));
    expect(reply).toEqual({ ok: false, error: 'the page is not the one that sent it' });
    expect(await getApplication(JOB)).toMatchObject({ status: 'filled' });
  });
});

describe('reportConfirmation', () => {
  it('reports a confirmation page to the background and says so', async () => {
    const send = vi.fn(async (): Promise<Reply> => ({ ok: true, submitted: true }));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(reportConfirmation(CONFIRMATION, send)).toBe(true);
    expect(send).toHaveBeenCalledWith({ type: 'confirmationPage', url: CONFIRMATION });
  });

  it('stays quiet everywhere else', () => {
    const send = vi.fn(async (): Promise<Reply> => ({ ok: true }));
    expect(reportConfirmation(JOB, send)).toBe(false);
    expect(reportConfirmation('https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application', send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
