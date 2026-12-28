// e2e 共用：往扩展的 storage 里放假 profile 和两份简历，读扩展 IndexedDB 里的投递记录。
// 都经 background service worker 做（扩展自己的 storage 和 IndexedDB，页面碰不到）。
// 还有：把 job-boards.greenhouse.io 换成本地的 harness 申请页（不访问外网）、读 harness 的 React state、
// 打开 side panel 的队列页、往队列里导入岗位、读 / 写自动存下来的页面、读工具栏角标。
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ApplicationRecord, SavedPage } from '@/utils/db';
import type { Automation } from '@/utils/storage';
import { expect } from './fixtures';
import { samplePdf } from './samplePdf';

export const JOB_URL = 'https://job-boards.greenhouse.io/acme/jobs/1';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));

/** 提交后的确认页（真实的确认页文字各公司自己写，扩展只看网址） */
const CONFIRMATION_HTML =
  '<!doctype html><html lang="en"><title>Thank you for applying</title><h1>Thank you for applying</h1><p>Your application has been received.</p></html>';

/**
 * job-boards.greenhouse.io 上的页面都换成 harness 里的文件（/acme/jobs/<数字> 都是同一个申请页，…/confirmation 是确认页）；
 * 别的网站一律拦掉
 */
export async function routeHarness(context: BrowserContext): Promise<void> {
  if (!existsSync(join(HARNESS_DIR, 'apply.html'))) {
    throw new Error('Harness is not built: run "npm run e2e" (it builds tests/e2e/harness first)');
  }
  // 只拦网页请求：chrome-extension:// 的请求（浮层的 CSS）要放行
  await context.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.host !== 'job-boards.greenhouse.io') return route.abort();
    if (/^\/acme\/jobs\/\d+$/.test(url.pathname)) return route.fulfill({ path: join(HARNESS_DIR, 'apply.html') });
    if (url.pathname.endsWith('/confirmation')) return route.fulfill({ contentType: 'text/html', body: CONFIRMATION_HTML });
    return route.fulfill({ path: join(HARNESS_DIR, url.pathname) });
  });
}

/** 在标签页里打开 side panel 的队列页 */
export async function openQueue(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.getByRole('heading', { name: 'Job queue' })).toBeVisible();
}

/** 经队列页的文件框导入一份岗位 JSON */
export async function importJobs(page: Page, jobs: unknown): Promise<void> {
  await page.getByLabel('Import jobs (JSON)…').setInputFiles({
    name: 'jobs-2026-12-20.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(jobs)),
  });
}

type TabsApi = { create(props: { url?: string; active?: boolean }): Promise<{ id?: number }>; update(id: number, props: { url: string }): Promise<unknown> };

/**
 * 扩展自己 tabs.create 开的标签页，第一个请求 Playwright 的 context.route 拦不到（会真的连到 Greenhouse）。
 * 测试里让 side panel 先开空白页、再导航过去：第二次导航 route 拦得到。真正的调用参数记在 __tabsCreated 里
 */
export async function openTabsThroughRoutes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { chrome: { tabs: TabsApi }; __tabsCreated: unknown[] };
    const tabs = g.chrome.tabs;
    const create = tabs.create.bind(tabs);
    g.__tabsCreated = [];
    tabs.create = async (props) => {
      g.__tabsCreated.push(props);
      const tab = await create({ ...props, url: 'about:blank' });
      if (tab.id !== undefined && props.url) await tabs.update(tab.id, { url: props.url });
      return tab;
    };
  });
}

export async function tabsCreated(page: Page): Promise<unknown[]> {
  return page.evaluate(() => (globalThis as unknown as { __tabsCreated: unknown[] }).__tabsCreated);
}

/** harness 申请页的 React state（页面把它印在 #state 里） */
export async function reactState(page: Page): Promise<Record<string, unknown>> {
  return JSON.parse((await page.locator('#state').textContent()) ?? '{}') as Record<string, unknown>;
}

// 假 profile（不是真人数据），和 tests/testProfile.ts 一样
export const PROFILE = {
  personal: {
    firstName: 'Ada',
    lastName: 'Lovelace',
    preferredName: '',
    email: 'ada@example.com',
    phone: '+1 415 555 0100',
    location: { city: 'San Francisco', state: 'CA', country: 'United States', zip: '94110' },
  },
  links: { linkedin: 'https://www.linkedin.com/in/ada', github: '', portfolio: '', other: [] },
  education: [],
  experience: [],
  workAuth: {
    usCitizen: true,
    authorizedUS: true,
    needsSponsorshipNow: false,
    needsSponsorshipFuture: false,
    clearance: '',
    note: '',
  },
  preferences: { relocate: true, remote: 'any', startDate: '', salaryExpectation: '' },
  eeo: { gender: 'Female', hispanicLatino: 'No', race: 'Asian', veteran: '', disability: '' },
  answers: {},
  skills: [],
  summary: '',
};

function resumeDoc(id: string, fileName: string, tags: string[]) {
  const base64 = samplePdf(['Ada Lovelace', fileName]).toString('base64');
  return { id, kind: 'resume', fileName, mime: 'application/pdf', tags, updatedAt: 1, base64, text: 'Ada Lovelace' };
}

export async function backgroundWorker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
}

/** 和 options 页存进去的格式一样：WXT storage 的 key 去掉 "local:" 前缀，版本信息在 "<key>$" 里 */
export async function seedStorage(context: BrowserContext, withProfile = true): Promise<void> {
  const docs = [
    resumeDoc('resume-default', 'Ada_Lovelace_Resume.pdf', ['default']),
    resumeDoc('resume-robotics', 'Ada_Lovelace_Robotics.pdf', ['robotics', 'perception']),
  ];
  const items: Record<string, unknown> = {
    docIndex: docs.map(({ base64: _b, text: _t, ...meta }) => meta),
    ...Object.fromEntries(docs.map((d) => [`doc:${d.id}`, d])),
  };
  if (withProfile) Object.assign(items, { profile: PROFILE, profile$: { v: 1 } });
  const worker = await backgroundWorker(context);
  await worker.evaluate((data) => {
    type StorageLocal = { set(items: Record<string, unknown>): Promise<void> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return chrome.storage.local.set(data);
  }, items);
}

/** 设置页 Automation 里的开关（没给的用默认值） */
export async function setAutomation(context: BrowserContext, automation: Partial<Automation>): Promise<void> {
  const worker = await backgroundWorker(context);
  await worker.evaluate((data) => {
    type StorageLocal = { set(items: Record<string, unknown>): Promise<void> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return chrome.storage.local.set({ automation: data });
  }, automation);
}

/** storage 里存着的 profile（options 页和答案库写的那份） */
export async function savedProfile(context: BrowserContext): Promise<Record<string, unknown> | undefined> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(async () => {
    type StorageLocal = { get(key: string): Promise<Record<string, unknown>> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return (await chrome.storage.local.get('profile')).profile as Record<string, unknown> | undefined;
  });
}

/**
 * 直接往扩展的 IndexedDB 里写投递记录，不经 Fill。库由扩展自己建（结构在 utils/db.ts）：
 * 先打开一个岗位页（浮层会查同公司记录，扩展这时建库）。库还没建好就等一会儿再试，绝不替扩展建一个空库
 */
export async function seedApplications(context: BrowserContext, records: ApplicationRecord[]): Promise<void> {
  const worker = await backgroundWorker(context);
  const put = () =>
    worker.evaluate(
      (rows) =>
        new Promise<'written' | 'no database yet'>((resolve, reject) => {
          const open = indexedDB.open('apply-autofill');
          open.onupgradeneeded = () => open.transaction?.abort(); // 库还不存在
          open.onerror = () => resolve('no database yet');
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('applications', 'readwrite');
            for (const row of rows) tx.objectStore('applications').put(row);
            tx.oncomplete = () => {
              db.close();
              resolve('written');
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      records,
    );
  await expect.poll(put, { message: 'the extension creates its IndexedDB' }).toBe('written');
}

/** 扩展自己的 IndexedDB 里这个岗位的投递记录 */
export async function applicationRecord(context: BrowserContext, url = JOB_URL): Promise<Record<string, unknown> | undefined> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(
    (id) =>
      new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
        const open = indexedDB.open('apply-autofill');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('applications')) return resolve(undefined);
          const get = db.transaction('applications').objectStore('applications').get(id);
          get.onsuccess = () => resolve(get.result as Record<string, unknown> | undefined);
          get.onerror = () => reject(get.error);
        };
      }),
    url,
  );
}


/** 所有投递记录（看有没有多记） */
export async function allApplications(context: BrowserContext): Promise<unknown[]> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('apply-autofill');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          if (!open.result.objectStoreNames.contains('applications')) return resolve([]);
          const all = open.result.transaction('applications').objectStore('applications').getAll();
          all.onsuccess = () => resolve(all.result);
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/** 扩展自己的 IndexedDB 里自动存下来的页面（只要说明，不带 HTML），旧的在前 */
export async function savedPages(context: BrowserContext): Promise<SavedPage[]> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(
    () =>
      new Promise<SavedPage[]>((resolve, reject) => {
        const open = indexedDB.open('apply-autofill');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('pages')) return resolve([]);
          const all = db.transaction('pages').objectStore('pages').getAll();
          all.onsuccess = () => resolve(all.result as SavedPage[]);
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/**
 * 直接往扩展的 IndexedDB 里写 n 份存下来的页面（不经页面），id 从 1 开始。和 seedApplications 一样，库由扩展自己建
 */
export async function seedPages(context: BrowserContext, n: number): Promise<void> {
  const worker = await backgroundWorker(context);
  const put = () =>
    worker.evaluate(
      (count) =>
        new Promise<'written' | 'no database yet'>((resolve, reject) => {
          const open = indexedDB.open('apply-autofill');
          open.onupgradeneeded = () => open.transaction?.abort(); // 库还不存在
          open.onerror = () => resolve('no database yet');
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(['pages', 'pageHtml'], 'readwrite');
            for (let id = 1; id <= count; id++) {
              const url = `https://job-boards.greenhouse.io/acme/jobs/${100 + id}`;
              tx.objectStore('pages').put({
                id,
                url,
                job: url,
                ats: 'greenhouse',
                company: 'Acme',
                title: 'Robotics Software Engineer',
                trigger: 'advance',
                fingerprint: `seeded-${id}`,
                problems: [],
                savedAt: Date.now() - 1000 * (count - id),
                exportedAt: 0,
              });
              tx.objectStore('pageHtml').put(`<!doctype html><p>seeded ${id}</p>`, id);
            }
            tx.oncomplete = () => {
              db.close();
              resolve('written');
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      n,
    );
  await expect.poll(put, { message: 'the extension creates its IndexedDB' }).toBe('written');
}

/** 工具栏图标上的角标字（该导出存下来的页面时是 “!”） */
export async function badgeText(context: BrowserContext): Promise<string> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(() => {
    type Action = { getBadgeText(details: object): Promise<string> };
    const { chrome } = globalThis as unknown as { chrome: { action: Action } };
    return chrome.action.getBadgeText({});
  });
}

// ---------- 假的 Claude API ----------

export type ClaudeCall = { headers: Record<string, string>; body: { model: string; fallbacks?: string; output_config?: { format?: { type?: string } }; messages: { content: { text: string }[] }[] } };

/**
 * 假的 Claude API：在扩展的 background 里换掉 fetch，api.anthropic.com 的请求不出网，
 * 按官方的流式格式（SSE）回答：选择题选最后一个选项，文字题写一句话。请求记在 __claudeCalls 里。
 * 走的是真的 SDK：请求头、流式解析、结构化输出的解析都和真调用一样
 */
export async function fakeClaude(context: BrowserContext): Promise<void> {
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => {
    type Question = { id: string; options?: string[] };
    const g = globalThis as unknown as { fetch: typeof fetch; __claudeCalls: unknown[] };
    const realFetch = g.fetch.bind(globalThis);
    g.__claudeCalls = [];
    g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (!request.url.startsWith('https://api.anthropic.com/')) return realFetch(input, init);
      const body = JSON.parse(await request.text()) as { model: string; messages: { content: { text: string }[] }[] };
      g.__claudeCalls.push({ headers: Object.fromEntries(request.headers), body });
      const blocks = body.messages[0]?.content ?? [];
      const last = blocks[blocks.length - 1]?.text ?? '';
      const questions = JSON.parse(/<questions>\n([\s\S]*)\n<\/questions>/.exec(last)?.[1] ?? '[]') as Question[];
      const answers = questions.map((q) => ({
        id: q.id,
        answer: q.options ? (q.options[q.options.length - 1] ?? '') : 'Because Acme builds robots that sort recycling.',
        needs_input: false,
        confidence: 'high',
        type: q.options ? 'other' : 'why_company',
      }));
      const events: [string, unknown][] = [
        [
          'message_start',
          {
            type: 'message_start',
            message: { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } },
          },
        ],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify({ answers }) } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 50 } }],
        ['message_stop', { type: 'message_stop' }],
      ];
      const sse = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' } });
    };
  });
}

/** 扩展发给（假的）Claude API 的请求 */
export async function claudeCalls(context: BrowserContext): Promise<ClaudeCall[]> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(() => (globalThis as unknown as { __claudeCalls: ClaudeCall[] }).__claudeCalls);
}
