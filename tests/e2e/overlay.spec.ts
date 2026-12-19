// 浮层和整个 Fill 流程在真实 Chromium 里跑一遍：扩展的 content script 挂在 job-boards.greenhouse.io 上
// （用 context.route 换成本地的 harness/apply.html，不访问外网），profile 和简历直接写进扩展的 storage。
// 断言：React state 真的更新、第二遍才出现的题也填了、薪资题和同意题没动、从来没提交、投递记录写进了扩展的 IndexedDB。
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';
import { samplePdf } from './samplePdf';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));
const JOB_URL = 'https://job-boards.greenhouse.io/acme/jobs/1';

// 假 profile（不是真人数据），和 tests/testProfile.ts 一样
const PROFILE = {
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

async function backgroundWorker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
}

/** 和 options 页存进去的格式一样：WXT storage 的 key 去掉 "local:" 前缀，版本信息在 "<key>$" 里 */
async function seedStorage(context: BrowserContext, withProfile = true): Promise<void> {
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

/** 扩展自己的 IndexedDB 里这个岗位的投递记录 */
async function applicationRecord(context: BrowserContext, url = JOB_URL): Promise<Record<string, unknown> | undefined> {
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

async function reactState(page: Page): Promise<Record<string, unknown>> {
  return JSON.parse((await page.locator('#state').textContent()) ?? '{}') as Record<string, unknown>;
}

test.beforeEach(async ({ context }) => {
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
});

test('Fill fills the form, leaves salary and consent alone, never submits, and records the application', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  await page.goto(JOB_URL);

  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Robotics Software Engineer at Acme');
  // 按标题挑了 robotics 那份简历，并说明理由
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  await expect(panel.getByText('Matched: robotics')).toBeVisible();

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  const status = panel.getByRole('status');
  await expect(status).toHaveText(/^Filled \d+ · already had a value 0 · not filled 2$/, { timeout: 30_000 });

  expect(await reactState(page)).toEqual({
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
    phone: '+1 415 555 0100',
    'candidate-location': 'San Francisco, California, United States',
    resume: 'Ada_Lovelace_Robotics.pdf',
    question_1: 'https://www.linkedin.com/in/ada',
    question_2: 'Yes',
    question_3: 'No',
    gender: 'Female',
    hispanic_ethnicity: 'No',
    race: 'Asian', // 选了 Hispanic = No 之后才出现，第二遍填上
  });
  await expect(panel.getByText('Resume uploaded: Ada_Lovelace_Robotics.pdf')).toBeVisible();

  // 没填的两题列出来，点一下滚过去并聚焦
  const notFilled = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Not filled (2)' }) });
  await expect(notFilled.getByRole('button')).toHaveText([
    /What are your salary expectations\?.*salary: fill in yourself/,
    /I have read and agree to the AI usage policy.*needs your confirmation/,
  ]);
  await notFilled.getByRole('button', { name: /salary expectations/ }).click();
  await expect(page.locator('#question_4')).toBeFocused();
  // 敏感题填了也要列出来让我核对
  const sensitive = panel.locator('section').filter({ has: page.getByRole('heading', { name: /^Sensitive answers/ }) });
  await expect(sensitive).toContainText('Are you legally authorized to work in the United States?');
  await expect(sensitive).toContainText('Please identify your race');

  const record = await applicationRecord(context);
  expect(record).toMatchObject({
    id: JOB_URL,
    url: JOB_URL,
    company: 'Acme',
    title: 'Robotics Software Engineer',
    ats: 'greenhouse',
    resumeId: 'resume-robotics',
    unfilledLabels: ['What are your salary expectations?', 'I have read and agree to the AI usage policy'],
    status: 'filled',
  });
  expect(record?.filledFields).toBe(12);

  // 再点一次：都已经有值，不重复上传，记录还是同一条
  await panel.getByRole('button', { name: 'Fill again' }).click();
  await expect(status).toHaveText('Filled 0 · already had a value 12 · not filled 2', { timeout: 30_000 });
  await expect(panel.getByText('Resume already attached: Ada_Lovelace_Robotics.pdf')).toBeVisible();
  expect((await applicationRecord(context))?.createdAt).toBe(record?.createdAt);

  const state = await reactState(page);
  expect(state.submitted).toBeUndefined();
  expect(state.question_4).toBeUndefined();
  expect(state.question_5).toBeUndefined();
});

test('debug highlight outlines every field with its state', async ({ context, page }) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');

  // Fill 之前：只标出认出来的题，title 里写着匹配到的 profile key
  await panel.getByLabel('Highlight fields').check();
  await expect(page.locator('#first_name')).toHaveAttribute('data-autofill-state', 'found');
  await expect(page.locator('#first_name')).toHaveAttribute('title', /personal\.firstName/);

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText(/^Filled/, { timeout: 30_000 });
  await expect(page.locator('#first_name')).toHaveAttribute('data-autofill-state', 'filled');
  await expect(page.locator('#question_4')).toHaveAttribute('data-autofill-state', 'unfilled');
  await expect(page.locator('[role=group][aria-labelledby="upload-label-resume"]')).toHaveAttribute(
    'data-autofill-state',
    'filled',
  );

  await panel.getByLabel('Highlight fields').uncheck();
  await expect(page.locator('[data-autofill-state]')).toHaveCount(0);
  await expect(page.locator('#first_name')).not.toHaveAttribute('title');
});

test('without a profile, Fill is disabled and the panel links to Settings', async ({ context, page, extensionId }) => {
  await seedStorage(context, false);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByText('No profile yet')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeDisabled();

  const [options] = await Promise.all([
    context.waitForEvent('page'),
    panel.getByRole('button', { name: 'Open Settings' }).click(),
  ]);
  await expect(options).toHaveURL(`chrome-extension://${extensionId}/options.html`);
});

test('the page cannot press Fill for me', async ({ context, page }) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');

  // 页面脚本（main world）摸得到 open 的 Shadow DOM，但它的 click() 不是真实点击
  await page.evaluate(() => {
    const host = document.querySelector('apply-autofill');
    const fill = [...(host?.shadowRoot?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Fill');
    if (!fill) throw new Error('Fill button not found');
    fill.click();
  });
  await page.waitForTimeout(1000);
  expect(await reactState(page)).toEqual({});
  await expect(panel.getByRole('status')).toHaveText('');
  expect(await applicationRecord(context)).toBeUndefined();
});

test('the panel opens by itself without taking focus; the launcher opens it with focus on Fill', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  // 样式真的进了 Shadow DOM：面板贴在右下角，不是 popover 默认的居中
  const box = await panel.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport && Math.round(viewport.width - (box.x + box.width))).toBe(16);

  await panel.getByRole('button', { name: 'Close Autofill panel' }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Autofill', exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeFocused();
});

test('inside a company site iframe the panel starts closed, with the button at the top of the iframe', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  // 公司官网：上面一段介绍，下面是 Greenhouse 的 iframe，像真实的内嵌一样被撑得和表单一样高
  await context.route('https://careers.acme.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body style="margin:0"><div style="height:200px">Join Acme</div>
        <iframe src="${JOB_URL}" style="display:block;width:800px;height:3000px;border:0"></iframe></body>`,
    }),
  );
  await page.goto('https://careers.acme.test/jobs/1');
  const frame = page.frameLocator('iframe');
  const launcher = frame.getByRole('button', { name: 'Autofill', exact: true });
  const panel = frame.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(launcher).toBeVisible();
  await expect(panel).toBeHidden();

  // 按钮在 iframe 的右上角，不在 3000px 之下的右下角
  const iframeBox = await page.locator('iframe').boundingBox();
  const offset = async (box: { x: number; y: number; width: number } | null) =>
    box && iframeBox ? [Math.round(box.y - iframeBox.y), Math.round(iframeBox.x + iframeBox.width - box.x - box.width)] : null;
  expect(await offset(await launcher.boundingBox())).toEqual([16, 16]);

  await launcher.click();
  await expect(panel).toBeVisible();
  // 第一次点开焦点就在 Fill 上（profile 在挂载时就读好了，Fill 不是禁用的）
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeFocused();
  expect(await offset(await panel.boundingBox())).toEqual([16, 16]);
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
});

test('navigating to another job inside the site starts over with a fresh panel', async ({ context, page }) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText(/^Filled/, { timeout: 30_000 });

  // 站内跳转（不重新加载页面）：上一个岗位的结果不能留在新岗位上，记录也要记在新岗位名下
  await page.evaluate(() => history.pushState({}, '', '/acme/jobs/2'));
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('');
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText(/^Filled 0 · already had a value 12/, { timeout: 30_000 });
  expect(await applicationRecord(context, 'https://job-boards.greenhouse.io/acme/jobs/2')).toMatchObject({
    filledFields: 12,
  });
  await expect(page.locator('apply-autofill')).toHaveCount(1);
});

test('if the page throws the overlay away (a React re-render), it comes back with its results', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText(/^Filled 12/, { timeout: 30_000 });

  // 像 Greenhouse 页面水合失败后整页重新渲染：body 里不认识的元素都被清掉
  await page.evaluate(() => document.querySelector('apply-autofill')?.remove());
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText(/^Filled 12/);

  // 我关掉的面板，挂回去之后也保持关着
  await panel.getByRole('button', { name: 'Close Autofill panel' }).click();
  await page.evaluate(() => document.querySelector('apply-autofill')?.remove());
  await expect(page.locator('apply-autofill')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Autofill', exact: true })).toBeVisible();
  await expect(panel).toBeHidden();
});
