// 自动存下来的页面，background 和设置页这边（lib/capture/、utils/db.ts）：
// 按指纹去重、存满了删哪些、导出、什么时候提醒（工具栏 “!”）、background 收 savePage 的规矩、数据库从第 1 版升上来。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleMessage } from '@/lib/background/handleMessage';
import { refreshPagesBadge } from '@/lib/capture/badge';
import { buildPagesExport, gzipJson, pagesFileName, PAGES_FORMAT } from '@/lib/capture/exportPages';
import type { PageProblem } from '@/lib/capture/problems';
import { reminderFor, reminderText, REMIND_AFTER, summarize } from '@/lib/capture/summary';
import { CORRECTED_REASON } from '@/lib/learn/learn';
import {
  getApplication,
  getDb,
  listPages,
  markPagesExported,
  PAGE_LIMITS,
  pagesToDrop,
  pagesToExport,
  resetDbConnectionForTests,
  savePage,
  type SavedPage,
  type SavedPageInput,
} from '@/utils/db';
import type { SavedPageMessage } from '@/utils/messages';
import { savePagesItem } from '@/utils/storage';

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory(); // 每个测试一个全新的空数据库
});

const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';

const input = (fingerprint: string, overrides: Partial<SavedPageInput> = {}): SavedPageInput => ({
  url: JOB,
  ats: 'greenhouse',
  company: 'Acme',
  title: 'Engineer',
  trigger: 'advance',
  fingerprint,
  problems: [],
  html: `<!doctype html><p>${fingerprint}</p>`,
  ...overrides,
});

/** 只要说明（汇总、提醒、该删哪些用） */
const page = (id: number, overrides: Partial<SavedPage> = {}): SavedPage => ({
  id,
  url: JOB,
  job: JOB,
  ats: 'greenhouse',
  company: 'Acme',
  title: 'Engineer',
  trigger: 'fill',
  fingerprint: `f${id}`,
  problems: [],
  savedAt: id,
  exportedAt: 0,
  ...overrides,
});

const failed = (label: string, reason = 'the list did not open'): PageProblem => ({ label, reason, kind: 'failed' });

describe('savePage', () => {
  it('stores the page and its HTML, numbers them in order and skips one that looks the same', async () => {
    expect(await savePage(input('a'), 100)).toBe('saved');
    expect(await savePage(input('b', { step: 'My Experience', trigger: 'list' }), 200)).toBe('saved');
    expect(await savePage(input('a'), 300)).toBe('duplicate');

    const pages = await listPages();
    expect(pages.map((p) => [p.id, p.fingerprint, p.savedAt, p.exportedAt])).toEqual([
      [1, 'a', 100, 0],
      [2, 'b', 200, 0],
    ]);
    expect(pages[1]).toMatchObject({ job: JOB, step: 'My Experience', trigger: 'list' });
    expect(pages[0]).not.toHaveProperty('html'); // HTML 单独存
    expect((await pagesToExport()).map((r) => r.html)).toEqual(['<!doctype html><p>a</p>', '<!doctype html><p>b</p>']);
  });

  it('after export only new pages are exported, and exporting twice keeps the first time', async () => {
    await savePage(input('a'));
    await savePage(input('b'));
    await markPagesExported([1], 500);
    await savePage(input('c'));
    expect((await pagesToExport()).map((r) => r.page.fingerprint)).toEqual(['b', 'c']);
    await markPagesExported([1, 2], 900);
    expect((await listPages()).map((p) => p.exportedAt)).toEqual([500, 900, 0]);
  });

  it('when full, drops the oldest exported page and its HTML', async () => {
    for (let i = 1; i <= PAGE_LIMITS.keep; i++) await savePage(input(`p${i}`));
    await markPagesExported([1, 2, 3]);
    await savePage(input('new'));
    const ids = (await listPages()).map((p) => p.id);
    expect(ids).toHaveLength(PAGE_LIMITS.keep);
    expect(ids[0]).toBe(2);
    const db = await getDb();
    expect(await db.get('pageHtml', 1)).toBeUndefined();
    expect(await db.get('pageHtml', 2)).toBeDefined();
  });
});

describe('pagesToDrop', () => {
  const many = (n: number, exported: (id: number) => boolean) =>
    Array.from({ length: n }, (_, i) => page(i + 1, { exportedAt: exported(i + 1) ? 1 : 0 }));

  it('keeps everything up to the limit', () => {
    expect(pagesToDrop(many(PAGE_LIMITS.keep, () => true))).toEqual([]);
  });

  it('drops exported pages first, oldest first, even when unexported ones are older', () => {
    const pages = many(PAGE_LIMITS.keep + 3, (id) => id > 10); // 1–10 没导出，后面的导出过
    expect(pagesToDrop(pages)).toEqual([11, 12, 13]);
  });

  it('never drops unexported pages until there are more than keepUnexported', () => {
    expect(pagesToDrop(many(150, () => false))).toEqual([]);
    expect(pagesToDrop(many(PAGE_LIMITS.keepUnexported + 2, () => false))).toEqual([1, 2]);
  });

  it('with some exported ones in a full store, drops those and the oldest unexported over the cap', () => {
    const pages = [...many(PAGE_LIMITS.keepUnexported + 1, () => false), page(999, { exportedAt: 5 })];
    expect(pagesToDrop(pages).toSorted((a, b) => a - b)).toEqual([1, 999]);
  });
});

describe('summarize / reminderFor', () => {
  it('groups the same problem across pages and counts applications, not Fills', () => {
    const summary = summarize([
      page(1, { job: 'a', company: 'Adobe', ats: 'workday', problems: [failed('How Did You Hear About Us?')] }),
      page(2, { job: 'a', company: 'Adobe', ats: 'workday', problems: [failed('How did you hear about us')] }),
      page(3, { job: 'b', company: 'NVIDIA', ats: 'workday', problems: [failed('How did you hear about us?'), failed('State', 'x')] }),
      page(4, { job: 'c', company: 'Acme', ats: 'greenhouse', problems: [failed('How did you hear about us?')] }),
      page(5, { job: 'd', problems: [{ label: 'Pronouns', reason: 'no answer in profile', kind: 'unmatched' }] }),
      page(6, { job: 'e', problems: [{ label: 'Pronouns', reason: 'no answer in profile', kind: 'unmatched' }] }),
    ]);
    expect(summary.map((s) => [s.ats, s.kind, s.label, s.jobs, s.companies])).toEqual([
      ['workday', 'failed', 'How Did You Hear About Us?', 2, ['Adobe', 'NVIDIA']],
      ['greenhouse', 'unmatched', 'Pronouns', 2, ['Acme']],
      ['workday', 'failed', 'State', 1, ['NVIDIA']],
      ['greenhouse', 'failed', 'How did you hear about us?', 1, ['Acme']],
    ]);
  });

  it(`asks for an export after ${REMIND_AFTER} new pages; exported ones do not count`, () => {
    const pages = Array.from({ length: REMIND_AFTER - 1 }, (_, i) => page(i + 1));
    expect(reminderFor(pages)).toBeUndefined();
    expect(reminderFor([...pages, page(500, { exportedAt: 7 })])).toBeUndefined();
    const due = reminderFor([...pages, page(501)]);
    expect(due).toEqual({ reason: 'count', pages: REMIND_AFTER });
    expect(due && reminderText(due)).toBe(`${REMIND_AFTER} pages saved since your last export. Export them so the fill rules can be fixed.`);
  });

  it('asks early when the same write failure shows up in 3 different applications', () => {
    const on = (id: number, job: string, problem: PageProblem) => page(id, { job, problems: [problem] });
    const hear = failed('How did you hear?', 'Workday search box: not supported yet, choose it yourself');
    expect(reminderFor([on(1, 'a', hear), on(2, 'a', hear), on(3, 'a', hear), on(4, 'b', hear)])).toBeUndefined();
    const due = reminderFor([on(1, 'a', hear), on(2, 'b', hear), on(3, 'c', hear)]);
    expect(due).toMatchObject({ reason: 'repeat', problem: { label: 'How did you hear?', jobs: 3 } });
    expect(due && reminderText(due)).toBe(
      '“How did you hear?” went wrong on 3 applications (Workday search box: not supported yet, choose it yourself). Export the saved pages so it can be fixed.',
    );
    // 规则不认得的题不提前提醒（很常见，Claude 会答），导出过的也不算
    const unmatched: PageProblem = { label: 'Pronouns', reason: 'no answer in profile', kind: 'unmatched' };
    expect(reminderFor([on(1, 'a', unmatched), on(2, 'b', unmatched), on(3, 'c', unmatched)])).toBeUndefined();
    expect(reminderFor([on(1, 'a', hear), on(2, 'b', hear), page(3, { job: 'c', problems: [hear], exportedAt: 1 })])).toBeUndefined();
  });

  it('groups answers I corrected without their values, between failures and unmatched, and reminds after 3', () => {
    const fixed = (id: number, job: string, wrote: string): SavedPage =>
      page(id, { job, problems: [{ label: 'City', reason: CORRECTED_REASON, kind: 'corrected', detail: `Fill wrote "${wrote}"` }] });
    const pronouns: PageProblem = { label: 'Pronouns', reason: 'r', kind: 'unmatched' };
    const summary = summarize([
      fixed(1, 'a', 'SF'),
      fixed(2, 'b', 'San Francisco'),
      page(3, { job: 'a', problems: [failed('State'), pronouns] }),
      page(4, { job: 'b', problems: [failed('State'), pronouns] }),
    ]);
    expect(summary.map((s) => [s.kind, s.label, s.jobs])).toEqual([
      ['failed', 'State', 2],
      ['corrected', 'City', 2],
      ['unmatched', 'Pronouns', 2],
    ]);
    expect(summary[1]).not.toHaveProperty('detail');
    const due = reminderFor([fixed(1, 'a', 'SF'), fixed(2, 'b', 'SF'), fixed(3, 'c', 'SF')]);
    expect(due && reminderText(due)).toBe(
      `“City” went wrong on 3 applications (${CORRECTED_REASON}). Export the saved pages so it can be fixed.`,
    );
  });
});

describe('export file', () => {
  it('is gzip JSON with the summary and every page', async () => {
    const rows = [
      { page: page(1, { problems: [failed('State')] }), html: '<p>one</p>' },
      { page: page(2, { job: 'b' }), html: '<p>two ✓</p>' },
    ];
    const data = buildPagesExport(rows, new Date('2026-12-25T10:00:00Z'));
    const blob = await gzipJson(data);
    const back: unknown = JSON.parse(gunzipSync(Buffer.from(await blob.arrayBuffer())).toString('utf8'));
    expect(back).toEqual(data);
    expect(data).toMatchObject({ format: PAGES_FORMAT, version: 1, exportedAt: '2026-12-25T10:00:00.000Z' });
    expect(data.pages.map((p) => p.html)).toEqual(['<p>one</p>', '<p>two ✓</p>']);
    expect(data.summary).toMatchObject([{ label: 'State', jobs: 1 }]);
  });

  it('is named by the local date and time', () => {
    expect(pagesFileName(new Date(2026, 11, 5, 9, 7))).toBe('apply-autofill-pages-2026-12-05-0907.json.gz');
  });
});

describe('refreshPagesBadge', () => {
  it('shows “!” with the reason when an export is due, and clears it after', async () => {
    for (let i = 1; i <= REMIND_AFTER; i++) await savePage(input(`p${i}`));
    await refreshPagesBadge();
    expect(await fakeBrowser.action.getBadgeText({})).toBe('!');
    expect(await fakeBrowser.action.getTitle({})).toContain(`${REMIND_AFTER} pages saved since your last export`);

    await markPagesExported((await listPages()).map((p) => p.id));
    await refreshPagesBadge();
    expect(await fakeBrowser.action.getBadgeText({})).toBe('');
    expect(await fakeBrowser.action.getTitle({})).toBe('Apply Autofill');
  });
});

describe('handleMessage: savePage', () => {
  const from = (url: string): Browser.runtime.MessageSender => ({ id: fakeBrowser.runtime.id, url });
  const message = (overrides: Partial<SavedPageMessage> = {}) => ({
    type: 'savePage' as const,
    page: { url: JOB, ats: 'greenhouse', company: 'Acme', title: 'Engineer', trigger: 'fill' as const, fingerprint: 'x', problems: [], html: '<p>x</p>', ...overrides },
  });

  it('saves pages from the page itself, once, when I turned it on', async () => {
    expect(await handleMessage(message(), from(JOB))).toEqual({ ok: true, saved: false }); // 默认不存
    await savePagesItem.setValue(true);
    expect(await handleMessage(message(), from(JOB))).toEqual({ ok: true, saved: true });
    expect(await handleMessage(message(), from(JOB))).toEqual({ ok: true, saved: false });
    expect(await listPages()).toHaveLength(1);
    expect(await getApplication(JOB)).toBeUndefined(); // 存页面不算投递记录
  });

  it('refuses other sites and saves nothing when the setting is off', async () => {
    expect(await handleMessage(message(), from('https://evil.example/apply'))).toMatchObject({ ok: false });
    await savePagesItem.setValue(false);
    expect(await handleMessage(message({ fingerprint: 'y' }), from(JOB))).toEqual({ ok: true, saved: false });
    expect(await listPages()).toEqual([]);
  });

  it('rejects an oversized page', async () => {
    const reply = await handleMessage(message({ html: 'x'.repeat(5_000_001) }), from(JOB));
    expect(reply).toEqual({ ok: false, error: 'malformed message' });
  });
});

describe('database upgrade', () => {
  it('adds the newer stores to a version 1 database and keeps the records', async () => {
    const v1 = await openDB('apply-autofill', 1, {
      upgrade(db) {
        db.createObjectStore('secrets');
        db.createObjectStore('queue', { keyPath: 'id' }).createIndex('status', 'status');
        const apps = db.createObjectStore('applications', { keyPath: 'id' });
        apps.createIndex('companyKey_createdAt', ['companyKey', 'createdAt']);
        apps.createIndex('status', 'status');
      },
    });
    await v1.put('applications', { id: JOB, url: JOB, company: 'Acme', companyKey: 'acme', status: 'filled', createdAt: 1 });
    v1.close();

    expect(await getApplication(JOB)).toMatchObject({ company: 'Acme' });
    expect(await savePage(input('a'))).toBe('saved');
    expect((await getDb()).version).toBe(3);
  });
});
