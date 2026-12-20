// e2e 共用：往扩展的 storage 里放假 profile 和两份简历，读扩展 IndexedDB 里的投递记录。
// 都经 background service worker 做（扩展自己的 storage 和 IndexedDB，页面碰不到）。
// 还有：把 job-boards.greenhouse.io 换成本地的 harness 申请页（不访问外网）、读 harness 的 React state。
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { samplePdf } from './samplePdf';

export const JOB_URL = 'https://job-boards.greenhouse.io/acme/jobs/1';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));

/** job-boards.greenhouse.io 上的页面都换成 harness 里的文件（/acme/jobs/1 是申请页）；别的网站一律拦掉 */
export async function routeHarness(context: BrowserContext): Promise<void> {
  if (!existsSync(join(HARNESS_DIR, 'apply.html'))) {
    throw new Error('Harness is not built: run "npm run e2e" (it builds tests/e2e/harness first)');
  }
  // 只拦网页请求：chrome-extension:// 的请求（浮层的 CSS）要放行
  await context.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.host !== 'job-boards.greenhouse.io') return route.abort();
    if (url.pathname === '/acme/jobs/1') return route.fulfill({ path: join(HARNESS_DIR, 'apply.html') });
    return route.fulfill({ path: join(HARNESS_DIR, url.pathname) });
  });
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

/** storage 里存着的 profile（options 页和答案库写的那份） */
export async function savedProfile(context: BrowserContext): Promise<Record<string, unknown> | undefined> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(async () => {
    type StorageLocal = { get(key: string): Promise<Record<string, unknown>> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return (await chrome.storage.local.get('profile')).profile as Record<string, unknown> | undefined;
  });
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

