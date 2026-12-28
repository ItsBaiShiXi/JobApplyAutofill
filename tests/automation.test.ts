// 不用我点的那些事（设置页 Automation，utils/storage.ts），background 这边：
// 从队列打开的岗位自动 Fill、提交后标 submitted / 打开下一个、重复填过的答案自动进答案库、
// 哪些题型可以不经 Review 直接写、自动导出、有新的构建时自己重新加载，还有 `npm run pages` 拆导出的文件。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { exportApplicationsCsv, exportPagesIfDue } from '@/lib/background/autoExport';
import { handleMessage } from '@/lib/background/handleMessage';
import { builtAt, reloadIfRebuilt } from '@/lib/background/selfUpdate';
import { buildPagesExport } from '@/lib/capture/exportPages';
import { answerOffscreen, PREPARE_PAGES } from '@/lib/capture/offscreen';
import { EXPORT_AFTER_MS, exportDue, REMIND_AFTER } from '@/lib/capture/summary';
import { TRUST_AFTER, trustedTypes } from '@/lib/llm/trust';
import { answerKey } from '@/lib/mapping/rules';
import {
  getApplication,
  getQueueItem,
  importQueue,
  listLearned,
  listPages,
  resetDbConnectionForTests,
  savePage,
  upsertApplication,
  type ApplicationInput,
  type ApplicationRecord,
  type QueueItem,
  type SavedPageInput,
} from '@/utils/db';
import type { Message, Reply } from '@/utils/messages';
import { AUTOMATION_DEFAULTS, profileItem, setAutomation, type Automation } from '@/utils/storage';
import { testProfile } from './testProfile';

const ASHBY = 'https://jobs.ashbyhq.com/acme/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application';
const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';
const NEXT = 'https://job-boards.greenhouse.io/acme/jobs/2';

const from = (url: string): Browser.runtime.MessageSender => ({ id: fakeBrowser.runtime.id, url });
const send = (message: Message, url = message.type === 'openOptions' ? JOB : (message as { url: string }).url): Promise<Reply> =>
  handleMessage(message, from(url));
const turn = (changes: Partial<Automation>) => setAutomation({ ...AUTOMATION_DEFAULTS, ...changes });

const queued = (url: string, overrides: Partial<QueueItem> = {}): QueueItem => ({
  id: url.replace(/\/application$/, ''),
  url,
  company: 'Acme',
  title: 'Engineer',
  priority: 2,
  source: 'duet',
  status: 'queued',
  addedAt: 1,
  ...overrides,
});

const application = (url: string, overrides: Partial<ApplicationInput> = {}): ApplicationInput => ({
  url,
  company: 'Acme',
  title: 'Engineer',
  ats: 'greenhouse',
  resumeId: 'r',
  filledFields: 3,
  unfilledLabels: [],
  llmAnswers: [],
  status: 'filled',
  ...overrides,
});

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('queuedResume: should the panel press Fill by itself?', () => {
  const autoFill = async (url: string) => {
    const reply = await send({ type: 'queuedResume', url });
    return reply.ok && reply.autoFill === true;
  };

  it('yes for a job I opened from the queue, once', async () => {
    await importQueue([queued(JOB, { status: 'opened' }), queued(NEXT)]);
    expect(await autoFill(JOB)).toBe(true);
    expect(await autoFill(NEXT)).toBe(false); // 在队列里，但不是从队列打开的
    expect(await autoFill('https://job-boards.greenhouse.io/acme/jobs/3')).toBe(false); // 自己逛到的
    await upsertApplication(application(JOB));
    expect(await autoFill(JOB)).toBe(false); // 填过了：再打开不重新传简历
  });

  it('continues a multi-step application after a reload, until it is submitted or half a day old', async () => {
    const workday = 'https://acme.wd5.myworkdayjobs.com/Careers/job/Engineer_R1/apply/applyManually';
    await upsertApplication(application(workday, { step: 'My Information' } as Partial<ApplicationInput>));
    expect(await autoFill(workday)).toBe(true);
    await upsertApplication(application(workday, { step: 'My Information' } as Partial<ApplicationInput>), Date.now() - 13 * 3600_000);
    expect(await autoFill(workday)).toBe(false);
    await upsertApplication(application(workday, { step: 'Review', status: 'submitted' } as Partial<ApplicationInput>));
    expect(await autoFill(workday)).toBe(false);
  });

  it('no when it is turned off', async () => {
    await importQueue([queued(JOB, { status: 'opened' })]);
    expect(await autoFill(JOB)).toBe(true);
    await turn({ fillQueued: false });
    expect(await autoFill(JOB)).toBe(false);
  });
});

describe('submittedHere (Ashby, Workday, other sites)', () => {
  const submitted = (url: string, sender = url) => send({ type: 'submittedHere', url }, sender);

  it('marks a job filled here; not one never filled; not for another site', async () => {
    expect(await submitted(ASHBY)).toEqual({ ok: true, submitted: false });
    await upsertApplication(application(ASHBY));
    expect(await submitted(ASHBY, 'https://evil.example/')).toMatchObject({ ok: false });
    expect(await getApplication(ASHBY)).toMatchObject({ status: 'filled' });
    expect(await submitted(ASHBY)).toEqual({ ok: true, submitted: true });
    expect(await getApplication(ASHBY)).toMatchObject({ status: 'submitted' });
  });

  it('opens the next job only when I turned that on and the job came from the queue', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await importQueue([queued(ASHBY, { status: 'opened' }), queued(NEXT)]);
    await upsertApplication(application(ASHBY));
    await submitted(ASHBY);
    expect(create).not.toHaveBeenCalled(); // 默认关

    await turn({ openNext: true });
    await upsertApplication(application(JOB)); // 不在队列里
    await submitted(JOB);
    expect(create).not.toHaveBeenCalled();

    const third = ASHBY.replace('1fc309c8', '2fc309c8');
    await importQueue([queued(third, { status: 'opened' })]);
    await upsertApplication(application(third));
    await submitted(third);
    expect(create).toHaveBeenCalledExactlyOnceWith({ url: NEXT, active: true });
    expect(await getQueueItem(NEXT)).toMatchObject({ status: 'opened' });
    await submitted(third); // 同一次提交报告两遍
    expect(create).toHaveBeenCalledOnce();
  });
});

describe('answers typed in several applications', () => {
  const QUESTION = 'What is your favorite programming language?';
  const type = (url: string, answer: string) =>
    send({ type: 'learnAnswers', url, company: 'Acme', answers: [{ label: QUESTION, answer, how: 'typed' }] });
  const library = async () => (await profileItem.getValue())?.answers;

  it('the second application with the same answer saves it; a different answer starts over', async () => {
    await profileItem.setValue(testProfile());
    await type(JOB, 'Rust');
    await type(JOB, 'Rust'); // 同一个岗位不算第二次
    await type(NEXT, 'TypeScript');
    expect(await library()).toEqual({});
    expect(await listLearned()).toHaveLength(1);
    await type(ASHBY, 'TypeScript');
    expect(await library()).toEqual({ [answerKey(QUESTION)]: 'TypeScript' });
    expect(await listLearned()).toEqual([]);
  });

  it('waits for me when it is turned off, or when there is no profile to save to', async () => {
    await type(JOB, 'Rust');
    await type(NEXT, 'Rust');
    expect(await listLearned()).toMatchObject([{ answer: 'Rust', seen: 2 }]);
    await profileItem.setValue(testProfile());
    await turn({ saveRepeated: false });
    await type(ASHBY, 'Rust');
    expect(await library()).toEqual({});
    expect(await listLearned()).toMatchObject([{ answer: 'Rust', seen: 3 }]);
  });
});

describe('trustedTypes', () => {
  type Answer = ApplicationRecord['llmAnswers'][number];
  const answer = (overrides: Partial<Answer> = {}): Answer => ({
    question: 'Q',
    answer: 'A',
    type: 'availability',
    confidence: 0.9,
    edited: false,
    ...overrides,
  });
  /** 一个岗位一条答案，n 越大越新 */
  const records = (answers: Answer[], status: ApplicationRecord['status'] = 'filled') =>
    answers.map((a, n) => ({ updatedAt: n, status, llmAnswers: [a] }) as unknown as ApplicationRecord);
  const many = (n: number, overrides?: Partial<Answer>) => Array.from({ length: n }, () => answer(overrides));

  it('needs 20 answers of that kind, with fewer than 2 of the last 20 changed', () => {
    expect(trustedTypes(records(many(TRUST_AFTER - 1)))).toEqual([]);
    expect(trustedTypes(records(many(TRUST_AFTER)))).toEqual(['availability']);
    expect(trustedTypes(records([...many(19), answer({ edited: true })]))).toEqual(['availability']);
    expect(trustedTypes(records([...many(18), ...many(2, { edited: true })]))).toEqual([]);
    expect(trustedTypes(records([...many(5, { edited: true }), ...many(20)]))).toEqual(['availability']); // 早先改过的不算
    expect(trustedTypes(records([...many(10), ...many(10, { type: 'other' })]))).toEqual([]); // 题型分开算
  });

  it('never trusts sensitive answers; unreviewed ones count only after I submit, or when I changed them', () => {
    expect(trustedTypes(records(many(50, { type: 'sensitive' })))).toEqual([]);
    expect(trustedTypes(records(many(20, { auto: true })))).toEqual([]);
    expect(trustedTypes(records(many(20, { auto: true }), 'submitted'))).toEqual(['availability']);
    expect(trustedTypes(records([...many(20), ...many(2, { auto: true, edited: true })]))).toEqual([]);
  });
});

const page = (n: number, overrides: Partial<SavedPageInput> = {}): SavedPageInput => ({
  url: `https://job-boards.greenhouse.io/acme/jobs/${n}`,
  ats: 'greenhouse',
  company: 'Acme',
  title: 'Engineer',
  trigger: 'fill',
  fingerprint: `f${n}`,
  problems: [],
  html: `<p>${n}</p>`,
  ...overrides,
});

describe('automatic export', () => {
  /** 假的 downloads / offscreen；离屏页面直接用真的 answerOffscreen 回答 */
  function chromeStubs(state: 'complete' | 'interrupted' = 'complete') {
    const download = vi.fn(async (_options: { url: string; filename: string; conflictAction: string; saveAs: boolean }) => 1);
    const offscreen = { createDocument: vi.fn(async () => {}), closeDocument: vi.fn(async () => {}) };
    Object.assign(fakeBrowser, {
      downloads: { download, search: async () => [{ id: 1, state, error: 'FILE_FAILED' }] },
      offscreen,
    });
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(
      (message: unknown) =>
        new Promise((resolveReply) => {
          answerOffscreen(message, { id: fakeBrowser.runtime.id }, resolveReply);
        }) as never,
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pages');
    return { download, offscreen };
  }

  it('is due when a reminder would show, or when the oldest new page is a day old', async () => {
    await savePage(page(1), 1000);
    const pages = await listPages();
    expect(exportDue(pages, 1000 + EXPORT_AFTER_MS - 1)).toBe(false);
    expect(exportDue(pages, 1000 + EXPORT_AFTER_MS)).toBe(true);
    expect(exportDue(pages.map((p) => ({ ...p, exportedAt: 5 })), 1000 + EXPORT_AFTER_MS)).toBe(false);
    expect(exportDue(Array.from({ length: REMIND_AFTER }, () => ({ ...pages[0]!, savedAt: 1000 })), 1000)).toBe(true);
  });

  it('downloads the pages without asking and marks them exported; the next call has nothing to do', async () => {
    const { download, offscreen } = chromeStubs();
    await savePage(page(1), 1);
    await savePage(page(2), 2);
    expect(await Promise.all([exportPagesIfDue(), exportPagesIfDue()])).toEqual([2, 2]); // 同时叫两次只导出一次
    expect(download).toHaveBeenCalledExactlyOnceWith({
      url: 'blob:pages',
      filename: expect.stringMatching(/^apply-autofill\/apply-autofill-pages-[\d-]+\.json\.gz$/),
      conflictAction: 'uniquify',
      saveAs: false,
    });
    expect((await listPages()).every((p) => p.exportedAt > 0)).toBe(true);
    expect(offscreen.closeDocument).toHaveBeenCalledTimes(2); // 开之前清一次，用完关掉
    expect(await exportPagesIfDue()).toBe(0);
    expect(download).toHaveBeenCalledOnce();
  });

  it('a failed download leaves the pages as new and waits an hour before trying again', async () => {
    const { download, offscreen } = chromeStubs('interrupted');
    await savePage(page(1), 1);
    const now = Date.now();
    expect(await exportPagesIfDue(now)).toBe(0);
    expect((await listPages())[0]?.exportedAt).toBe(0);
    expect(offscreen.closeDocument).toHaveBeenCalledTimes(2);
    await exportPagesIfDue(now + 1000);
    expect(download).toHaveBeenCalledOnce();
    chromeStubs();
    expect(await exportPagesIfDue(now + 61 * 60_000)).toBe(1);
  });

  it('writes nothing when it is turned off', async () => {
    const { download } = chromeStubs();
    await turn({ exportFiles: false });
    await savePage(page(1), 1);
    await upsertApplication(application(JOB));
    expect(await exportPagesIfDue()).toBe(0);
    await exportApplicationsCsv();
    expect(download).not.toHaveBeenCalled();
  });

  it('a submission rewrites applications.csv in place', async () => {
    const { download } = chromeStubs();
    await upsertApplication(application(JOB, { company: 'Acmé, Inc.' }));
    await send({ type: 'submittedHere', url: JOB });
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    const options = download.mock.calls[0]?.[0];
    expect(options).toMatchObject({ filename: 'apply-autofill/applications.csv', conflictAction: 'overwrite', saveAs: false });
    expect(decodeURIComponent(options?.url.split(',').slice(1).join(',') ?? '')).toMatch(/\r\n"Acmé, Inc\.",Engineer,.*,submitted,/);
  });

  it('the offscreen page answers only the background', () => {
    const reply = vi.fn();
    const id = fakeBrowser.runtime.id;
    expect(answerOffscreen({ type: 'savePage' }, { id }, reply)).toBe(false);
    expect(answerOffscreen(PREPARE_PAGES, { id: 'other' }, reply)).toBe(false);
    expect(answerOffscreen(PREPARE_PAGES, { id, tab: { id: 1 } as Browser.tabs.Tab }, reply)).toBe(false);
    expect(reply).not.toHaveBeenCalled();
  });
});

describe('reloadIfRebuilt', () => {
  const RUNNING = '0.0.1 built 2026-12-26T10:00:00.000Z';
  const NEWER = '0.0.1 built 2026-12-26T11:00:00.000Z';
  const NOW = Date.parse('2026-12-26T12:00:00.000Z');

  function setup({ running = RUNNING, onDisk = NEWER as string | null, tabs = 0, contexts = 0, embedded = undefined as 'answers' | 'frozen' | undefined } = {}) {
    const reload = vi.fn();
    Object.assign(fakeBrowser.runtime, { reload, getContexts: async () => Array.from({ length: contexts }, () => ({})) });
    vi.spyOn(fakeBrowser.runtime, 'getManifest').mockReturnValue({ version_name: running } as never);
    // 按申请网站的网址查：tabs 个；查全部：还有一个公司官网（id 7），embedded 说它里面有没有嵌着申请表
    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation((async (query: { url?: string[] }) =>
      query.url ? Array.from({ length: tabs }, () => ({})) : [{ id: 7 }, {}]) as never);
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation((async () => {
      if (embedded === undefined) throw new Error('Could not establish connection. Receiving end does not exist.');
      return embedded === 'answers' ? { here: true } : new Promise(() => {});
    }) as never);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ version_name: onDisk })));
    return reload;
  }

  it('reloads for a newer build when nothing is open, once per build', async () => {
    const reload = setup();
    expect(await reloadIfRebuilt(NOW)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
    expect(await reloadIfRebuilt(NOW)).toBe(false); // 加载完还是旧的：不再重来
  });

  it.each([
    ['the same build', { onDisk: RUNNING }],
    ['an older build', { running: NEWER, onDisk: RUNNING }],
    ['a development build', { running: '' }],
    ['a build without a time', { onDisk: null }],
    ['an application page open', { tabs: 1 }],
    ['the side panel or settings open', { contexts: 1 }],
    ['an application form inside a company site', { embedded: 'answers' as const }],
    ['such a tab that Chrome has frozen', { embedded: 'frozen' as const }],
  ])('stays with %s', async (_name, options) => {
    const reload = setup(options);
    expect(await reloadIfRebuilt(NOW)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('gives a build a minute to finish, and survives a missing manifest', async () => {
    const reload = setup();
    expect(await reloadIfRebuilt(Date.parse('2026-12-26T11:00:30.000Z'))).toBe(false);
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await reloadIfRebuilt(NOW)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(builtAt('1.2.3')).toBeUndefined();
  });
});

describe('npm run pages', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'autofill-pages-'));
    mkdirSync(join(dir, 'downloads'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const run = () =>
    execFileSync(process.execPath, [resolve('scripts/unpack-pages.ts'), 'downloads'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

  async function exportFile(name: string, inputs: SavedPageInput[], firstId: number): Promise<void> {
    const rows = inputs.map(({ html, ...rest }, i) => ({
      page: { ...rest, id: firstId + i, job: rest.url, savedAt: 1, exportedAt: 0 },
      html,
    }));
    writeFileSync(join(dir, 'downloads', name), gzipSync(JSON.stringify(buildPagesExport(rows))));
  }

  it('unpacks what is new and counts a problem across all exports', async () => {
    const problem = { label: 'City', reason: 'the list did not open', kind: 'failed' as const };
    await exportFile('apply-autofill-pages-2026-12-26-1000.json.gz', [page(1, { problems: [problem] }), page(2)], 1);
    writeFileSync(join(dir, 'downloads', 'other.json.gz'), 'not ours');
    expect(run()).toContain('2 pages');
    const first = join(dir, 'private', 'pages', 'apply-autofill-pages-2026-12-26-1000');
    expect(readdirSync(first).sort()).toEqual(['001-greenhouse-acme-fill.html', '002-greenhouse-acme-fill.html', 'pages.json', 'summary.md']);
    expect(readFileSync(join(first, '001-greenhouse-acme-fill.html'), 'utf8')).toBe('<p>1</p>');

    writeFileSync(join(first, '001-greenhouse-acme-fill.html'), 'kept'); // 拆过的不重拆
    await exportFile('apply-autofill-pages-2026-12-27-1000.json.gz', [page(3, { problems: [problem] })], 3);
    run();
    expect(readFileSync(join(first, '001-greenhouse-acme-fill.html'), 'utf8')).toBe('kept');
    const all = readFileSync(join(dir, 'private', 'pages', 'SUMMARY.md'), 'utf8');
    expect(all).toContain('3 pages from 3 applications');
    expect(all).toContain(
      '| greenhouse | failed | City | the list did not open | 2 | Acme | apply-autofill-pages-2026-12-27-1000/003-greenhouse-acme-fill.html |',
    );
  });
});
