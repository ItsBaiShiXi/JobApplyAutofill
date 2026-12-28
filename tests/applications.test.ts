// @vitest-environment jsdom
// @vitest-environment-options {"url": "ftp://extension.test/"}
// （网址不能是 http：utils/db.ts 会当成在招聘网站里、拒绝打开；jsdom 又不给 chrome-extension: 存储）
// 不经 Fill 的投递也收进来：点了 Submit 又看到提交成功的（全部手填）、popup 和岗位页上我自己记的；来源怎么认；
// popup 从页面上认出公司、职位、链接。LinkedIn / Indeed 的 HTML 是照它们的写法编的，不是真实页面。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { storage } from 'wxt/utils/storage';
import { prefillFrom } from '@/lib/applications/prefill';
import { boardJobUrl, pickFrame, readJobPage } from '@/lib/applications/readPage';
import { guessSource, sourceOf } from '@/lib/applications/source';
import { checkSubmittedTab, handleMessage } from '@/lib/background/handleMessage';
import { CLICK_VALID_MS, rememberSubmitClick, submitClickFor } from '@/lib/background/submitClicks';
import { submittedAtFrom } from '@/lib/ui/ApplicationForm';
import {
  addSubmitted,
  getApplication,
  getQueueItem,
  importQueue,
  listApplications,
  resetDbConnectionForTests,
  undoSubmitted,
  upsertApplication,
  type ApplicationInput,
  type QueueItem,
} from '@/utils/db';

const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';
const CONFIRMATION = `${JOB}/confirmation`;
const SITE = 'https://careers.example.com';

const filled = (overrides: Partial<ApplicationInput> = {}): ApplicationInput => ({
  url: JOB,
  company: 'Acme',
  title: 'Robot Engineer',
  ats: 'greenhouse',
  resumeId: 'resume-swe',
  filledFields: 10,
  unfilledLabels: [],
  llmAnswers: [],
  status: 'filled',
  ...overrides,
});
const queued: QueueItem = { id: JOB, url: JOB, company: 'Acme', title: 'Robot Engineer', priority: 2, source: 'duet', status: 'opened', addedAt: 1 };

type Tab = Browser.tabs.Tab;
const from = (url: string, tab?: Partial<Tab>): Browser.runtime.MessageSender => ({
  id: fakeBrowser.runtime.id,
  url,
  ...(tab ? { tab: tab as Tab } : {}),
});
const clickSubmit = (url = JOB, tab?: Partial<Tab>) =>
  handleMessage({ type: 'submitClicked', url, company: 'Acme', title: 'Robot Engineer' }, from(url, tab));

beforeEach(async () => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
});

describe('guessSource', () => {
  it.each([
    ['https://www.linkedin.com/jobs/view/1', undefined, 'linkedin'],
    [`${JOB}?utm_source=LinkedIn`, undefined, 'linkedin'],
    ['https://jobs.lever.co/acme/1/apply?lever-source%5B%5D=Indeed', undefined, 'indeed'],
    ['https://acme.wd5.myworkdayjobs.com/x/job/y_1?source=LinkedIn_Jobs', undefined, 'linkedin'],
    [JOB, 'https://www.linkedin.com/feed/', 'linkedin'],
    [JOB, 'https://uk.indeed.com/viewjob?jk=1', 'indeed'],
    [`${JOB}?gh_src=abc123`, undefined, undefined],
    [`${JOB}?utm_source=newsletter`, 'https://www.google.com/', undefined],
    [JOB, 'https://notlinkedin.com/', undefined],
    [`${JOB}?q=linkedin`, undefined, undefined],
  ])('%s opened from %s → %s', (page, opener, expected) => {
    expect(guessSource(page, opener)).toBe(expected);
  });

  it('older records in the queue came from Duet', () => {
    expect(sourceOf({ queueId: JOB })).toBe('duet');
    expect(sourceOf({ queueId: JOB, source: 'friend' })).toBe('friend');
    expect(sourceOf({})).toBeUndefined();
  });
});

describe('addSubmitted', () => {
  it('adds a record and marks the job in the queue; undo takes both back', async () => {
    await importQueue([queued]);
    const { record, outcome } = await addSubmitted({ url: `${JOB}?gh_src=x`, company: 'Acme', title: 'Robot Engineer', addedBy: 'me' }, 5000);
    expect(outcome).toBe('added');
    expect(record).toMatchObject({ id: JOB, queueId: JOB, status: 'submitted', submittedAt: 5000, source: 'duet', ats: 'greenhouse', addedBy: 'me' });
    expect(await getQueueItem(JOB)).toMatchObject({ status: 'submitted', beforeSubmitted: 'opened' });
    expect(await undoSubmitted(record.id)).toEqual({ queue: 'opened', removed: true });
    expect(await getApplication(JOB)).toBeUndefined();
  });

  it('a job I filled is marked, with what I say now; the Fill results stay', async () => {
    await upsertApplication(filled({ source: 'linkedin' }), 1000);
    const { outcome } = await addSubmitted({ url: JOB, company: 'Acme', title: 'Robot Engineer II', source: 'friend', addedBy: 'me' }, 5000);
    expect(outcome).toBe('marked');
    const record = await getApplication(JOB);
    expect(record).toMatchObject({ status: 'submitted', submittedAt: 5000, title: 'Robot Engineer II', source: 'friend', filledFields: 10, createdAt: 1000 });
    expect(record?.addedBy).toBeUndefined();
    expect(await undoSubmitted(JOB)).toEqual({ removed: false }); // 填过的不删
    expect(await getApplication(JOB)).toMatchObject({ status: 'filled' });
  });

  it('a job already submitted is left as it was', async () => {
    await addSubmitted({ url: JOB, company: 'Acme', title: 'Robot Engineer', source: 'friend', addedBy: 'me' }, 5000);
    const again = await addSubmitted({ url: JOB, company: 'Other', title: 'Other', source: 'indeed', addedBy: 'me' }, 9000);
    expect(again.outcome).toBe('already');
    expect(await getApplication(JOB)).toMatchObject({ company: 'Acme', source: 'friend', submittedAt: 5000 });
  });

  it('without a link, company and title tell jobs apart', async () => {
    const add = (company: string, title: string) => addSubmitted({ url: '', company, title, addedBy: 'me' });
    const first = await add('Acme, Inc.', 'Robot Engineer');
    expect((await add('ACME', 'robot  engineer ')).outcome).toBe('already');
    expect((await add('Acme', 'Data Engineer')).outcome).toBe('added');
    expect((await add('机器人公司', 'Robot Engineer')).outcome).toBe('added'); // companyKey 是空的也分得开
    expect(await listApplications()).toHaveLength(3);
    expect(await undoSubmitted(first.record.id)).toEqual({ removed: true });
    expect(await listApplications()).toHaveLength(2);
  });

  it('filling it later keeps it submitted, with my source and notes', async () => {
    await addSubmitted({ url: JOB, company: 'Acme', title: 'Robot Engineer', source: 'recruiter', notes: 'Call Kim', addedBy: 'me' }, 5000);
    await upsertApplication(filled({ source: 'linkedin' }), 9000);
    const record = await getApplication(JOB);
    expect(record).toMatchObject({ status: 'submitted', submittedAt: 5000, source: 'recruiter', notes: 'Call Kim', filledFields: 10 });
    expect(record?.addedBy).toBeUndefined();
  });
});

describe('submitting without pressing Fill', () => {
  it('a confirmation page after I pressed Submit adds the application', async () => {
    await clickSubmit();
    expect(await getApplication(JOB)).toBeUndefined(); // 只点了 Submit 不算
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toEqual({ ok: true, submitted: true });
    expect(await getApplication(JOB)).toMatchObject({ company: 'Acme', title: 'Robot Engineer', status: 'submitted', addedBy: 'submit' });
    // 刷新确认页：不再收一次，撤回以后也不会又冒出来
    await undoSubmitted(JOB);
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toEqual({ ok: true, submitted: false });
    expect(await getApplication(JOB)).toBeUndefined();
  });

  it('works for pages that keep their address, and knows the LinkedIn tab it was opened from', async () => {
    const linkedin = await fakeBrowser.tabs.create({ url: 'https://www.linkedin.com/jobs/' });
    const url = 'https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000001/application';
    const tab = { id: 77, openerTabId: linkedin.id! };
    await clickSubmit(url, tab);
    expect(await handleMessage({ type: 'submittedHere', url }, from(url, tab))).toEqual({ ok: true, submitted: true });
    expect(await getApplication(url)).toMatchObject({ ats: 'ashby', source: 'linkedin' });
  });

  it('another job, an old click and a click reported by another site do not count', async () => {
    await clickSubmit(`${JOB}2`);
    expect(await handleMessage({ type: 'confirmationPage', url: CONFIRMATION }, from(CONFIRMATION))).toEqual({ ok: true, submitted: false });
    await rememberSubmitClick({ url: JOB, company: 'Acme', title: 'x', at: Date.now() - CLICK_VALID_MS - 1 });
    expect(await submitClickFor(JOB)).toBeUndefined();
    const reply = await handleMessage({ type: 'submitClicked', url: JOB, company: 'A', title: 'B' }, from('https://evil.example/'));
    expect(reply).toMatchObject({ ok: false });
    expect(await submitClickFor(JOB)).toBeUndefined();
  });
});

describe('another site that goes to a new page after Submit', () => {
  const APPLY = `${SITE}/jobs/7/apply`;
  const shows = (text: string) =>
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([{ frameId: 0, documentId: 'd', result: text }] as never);
  // 另一个网站、另一个标签页也放行过：挡住它们的得是“在哪儿点的 Submit”
  const grant = () => storage.setItem('session:genericGrants', { '5': [SITE, 'https://other.example.com'], '6': [SITE] });
  const tab = (url: string, id = 5) => ({ id, url }) as Tab;

  beforeEach(async () => {
    await grant();
    await clickSubmit(APPLY, { id: 5 });
  });

  it('is recorded when the new page says so', async () => {
    shows('Thank you\nfor applying!');
    await checkSubmittedTab(tab(`${SITE}/thanks`));
    expect(await getApplication(APPLY)).toMatchObject({ status: 'submitted', addedBy: 'submit', ats: 'other' });
  });

  it('is not when it says something else, in another tab, or on another site', async () => {
    const read = shows('Please fix the errors below');
    await checkSubmittedTab(tab(APPLY));
    expect(read).toHaveBeenCalledOnce();
    shows('Thank you for applying!');
    read.mockClear();
    await checkSubmittedTab(tab(`${SITE}/thanks`, 6));
    await checkSubmittedTab(tab('https://other.example.com/thanks'));
    expect(read).not.toHaveBeenCalled();
    expect(await listApplications()).toEqual([]);
  });

  it('is not read once the tab is no longer allowed', async () => {
    await storage.removeItem('session:genericGrants');
    const read = shows('Thank you for applying!');
    await checkSubmittedTab(tab(`${SITE}/thanks`));
    expect(read).not.toHaveBeenCalled();
  });
});

describe('readJobPage', () => {
  const read = (url: string, html: string) => readJobPage({ url, html });

  it('a LinkedIn job page: from the page title', () => {
    expect(read('https://www.linkedin.com/jobs/view/robot-engineer-at-acme-123/?trk=x', '<title>(3) Robot Engineer | Acme | LinkedIn</title>')).toEqual({
      url: 'https://www.linkedin.com/jobs/view/123',
      company: 'Acme',
      title: 'Robot Engineer',
      confirmation: false,
    });
  });

  it('LinkedIn search: the job open on the right, not its neighbours', () => {
    const html = `<title>(3) robot Jobs | LinkedIn</title>
      <ul><li><a href="/jobs/view/9/">Data Engineer</a><a href="/company/globex/">Globex</a></li>
      <li><a href="/jobs/view/123/?x=1"><span aria-hidden="true">Robot Engineer</span><span>Robot Engineer with verification</span></a></li></ul>
      <main><a href="/company/acme/life"><img></a><a href="/company/acme/life">Acme</a><h1><a href="/jobs/view/123/">Robot Engineer</a></h1></main>`;
    expect(read('https://www.linkedin.com/jobs/search/?currentJobId=123&keywords=robot', html)).toMatchObject({
      url: 'https://www.linkedin.com/jobs/view/123',
      company: 'Acme',
      title: 'Robot Engineer',
    });
  });

  it('LinkedIn: leaves blank what it cannot tell', () => {
    const list = '<title>robot Jobs | LinkedIn</title><div><a href="/jobs/view/123/">Robot Engineer</a><a href="/jobs/view/9/">Data Engineer</a><a href="/company/globex/">Globex</a></div>';
    expect(read('https://www.linkedin.com/jobs/search/?currentJobId=123', list)).toMatchObject({ company: '', title: 'Robot Engineer' });
    expect(read('https://www.linkedin.com/feed/', '<title>Feed | LinkedIn</title>')).toMatchObject({ url: '', company: '', title: '' });
  });

  it('Indeed: the job key, title and company', () => {
    const html = `<title>x</title><h2 data-testid="jobsearch-JobInfoHeader-title">Robot Engineer - job post</h2><div data-testid="inlineHeader-companyName"><a>Acme</a></div>`;
    expect(read('https://www.indeed.com/jobs?q=robot&vjk=ab12', html)).toMatchObject({
      url: 'https://www.indeed.com/viewjob?jk=ab12',
      company: 'Acme',
      title: 'Robot Engineer',
    });
    expect(boardJobUrl('https://www.indeed.com/jobs?q=robot')).toBeUndefined();
    expect(boardJobUrl(JOB)).toBeUndefined();
  });

  it('a supported site and any other site: the same details the panel shows', () => {
    const discord = readFileSync('fixtures/greenhouse/discord.html', 'utf8');
    const job = read('https://job-boards.greenhouse.io/discord/jobs/1', discord);
    expect(job.company).toBe('Discord');
    expect(job.title).not.toBe('');
    expect(job.confirmation).toBe(false);
    const posting = '<script type="application/ld+json">{"@type":"JobPosting","title":"Robot Engineer","hiringOrganization":{"name":"Acme"}}</script>';
    expect(read(`${SITE}/jobs/7`, `<head>${posting}</head>`)).toMatchObject({ url: `${SITE}/jobs/7`, company: 'Acme', title: 'Robot Engineer' });
  });

  it('sees a thank-you page, but not the words inside a script', () => {
    expect(read(`${SITE}/x`, '<p>Thank you for applying!</p>').confirmation).toBe(true);
    expect(read(`${SITE}/x`, '<p>Apply</p><script>var done = "Thank you for applying!"</script>').confirmation).toBe(false);
  });

  it('prefers the application form embedded in a company site', () => {
    const site = { url: `${SITE}/jobs`, html: '' };
    const embed = { url: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1', html: '' };
    expect(pickFrame([site, { url: 'about:blank', html: '' }, embed])).toBe(embed);
    expect(pickFrame([site, { url: 'about:blank', html: '' }])).toBe(site);
    expect(pickFrame([])).toBeUndefined();
  });
});

describe('prefillFrom', () => {
  const NOW = 1_000_000_000_000;
  const thanks = [{ url: `${SITE}/thanks`, html: '<title>Thanks - Example</title><h1>Thank you for applying</h1>' }];

  it('after submitting: the job I just filled on this site', async () => {
    await upsertApplication(filled({ url: `${SITE}/jobs/1/apply`, title: 'Older' }), NOW - 5000);
    await upsertApplication(filled({ url: `${SITE}/jobs/2/apply`, title: 'Newer', source: 'indeed' }), NOW - 1000);
    await upsertApplication(filled({ url: 'https://other.example.com/apply', title: 'Elsewhere' }), NOW);
    expect(await prefillFrom(thanks, undefined, NOW)).toMatchObject({ url: `${SITE}/jobs/2/apply`, title: 'Newer', source: 'indeed' });
  });

  it('a thank-you page it knows nothing about stays blank', async () => {
    await upsertApplication(filled({ url: `${SITE}/jobs/1/apply` }), NOW - 2 * 24 * 60 * 60 * 1000);
    expect(await prefillFrom(thanks, 'https://www.linkedin.com/jobs/', NOW)).toEqual({ url: '', company: '', title: '', source: 'linkedin' });
  });

  it('a job page is that job, not the one filled last on the same site', async () => {
    await upsertApplication(filled({ url: `${SITE}/jobs/1/apply`, title: 'Older' }), NOW - 5000);
    const page = [{ url: `${SITE}/jobs/9`, html: '<title>Robot Engineer - Acme</title>' }];
    expect(await prefillFrom(page, undefined, NOW)).toMatchObject({ url: `${SITE}/jobs/9`, title: 'Robot Engineer', company: 'Acme' });
  });

  it('a job in the queue: names and source from the queue', async () => {
    await importQueue([queued]);
    expect(await prefillFrom([{ url: JOB, html: '' }], undefined, NOW)).toMatchObject({ company: 'Acme', title: 'Robot Engineer', source: 'duet' });
  });
});

describe('submittedAtFrom', () => {
  it('today is now; an earlier day is noon that day, local time', () => {
    const now = new Date(2026, 11, 27, 9, 30).getTime();
    expect(submittedAtFrom('2026-12-27', now)).toBe(now);
    expect(submittedAtFrom('', now)).toBe(now);
    expect(submittedAtFrom('2026-12-20', now)).toBe(new Date(2026, 11, 20, 12).getTime());
  });
});
